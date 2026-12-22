"""Google Calendar API wrapper with a realistic DRY_RUN mock mode."""

from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path

from app.config import settings
from app.schemas import CalendarSlot

SCOPES = [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/userinfo.profile",
]

# In-memory audit log used when DRY_RUN=true.
CREATED_EVENTS_LOG: list[dict] = []

# Deterministic mock busy block in Asia/Kolkata (+05:30) for demos & tests.
MOCK_BUSY_BLOCKS: list[dict] = [
    {
        "start": "2026-12-23T10:30:00+05:30",
        "end": "2026-12-23T12:00:00+05:30",
        "summary": "Engineering Sprint Review",
    },
]


def _is_dry_run(dry_run: bool | None) -> bool:
    return settings.dry_run if dry_run is None else dry_run


def _get_calendar_service():
    """Authenticate via OAuth 2.0 and return a Google Calendar API resource."""
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials
    from google_auth_oauthlib.flow import InstalledAppFlow
    from googleapiclient.discovery import build

    token_path = Path(settings.google_token_file)
    creds = None
    if token_path.exists():
        creds = Credentials.from_authorized_user_file(str(token_path), SCOPES)

    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
        else:
            flow = InstalledAppFlow.from_client_secrets_file(
                settings.google_credentials_file, SCOPES
            )
            creds = flow.run_local_server(port=0)
        token_path.write_text(creds.to_json(), encoding="utf-8")

    return build("calendar", "v3", credentials=creds)


def _overlaps(a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime) -> bool:
    return a_start < b_end and b_start < a_end


def check_free_busy(
    start_iso: str,
    end_iso: str,
    timezone: str | None = None,
    dry_run: bool | None = None,
) -> list[CalendarSlot]:
    """Check whether the requested slot is free; suggest a fallback if busy."""
    tz = timezone or settings.timezone
    req_start = datetime.fromisoformat(start_iso)
    req_end = datetime.fromisoformat(end_iso)
    duration = req_end - req_start

    if _is_dry_run(dry_run):
        conflicts = [
            block
            for block in MOCK_BUSY_BLOCKS
            if _overlaps(
                req_start,
                req_end,
                datetime.fromisoformat(block["start"]),
                datetime.fromisoformat(block["end"]),
            )
        ]
        if not conflicts:
            return [CalendarSlot(start=start_iso, end=end_iso, available=True, summary="Free")]

        conflict = conflicts[0]
        alt_start = datetime.fromisoformat(conflict["end"]) + timedelta(minutes=30)
        alt_end = alt_start + duration
        return [
            CalendarSlot(
                start=start_iso,
                end=end_iso,
                available=False,
                summary=f"Conflict: {conflict['summary']}",
            ),
            CalendarSlot(
                start=alt_start.isoformat(),
                end=alt_end.isoformat(),
                available=True,
                summary="Suggested alternative (Free)",
            ),
        ]

    service = _get_calendar_service()
    body = {
        "timeMin": start_iso,
        "timeMax": end_iso,
        "timeZone": tz,
        "items": [{"id": "primary"}],
    }
    result = service.freebusy().query(body=body).execute()
    busy_windows = result.get("calendars", {}).get("primary", {}).get("busy", [])

    if not busy_windows:
        return [CalendarSlot(start=start_iso, end=end_iso, available=True, summary="Free")]

    last_busy_end = max(datetime.fromisoformat(w["end"]) for w in busy_windows)
    alt_start = last_busy_end + timedelta(minutes=30)
    alt_end = alt_start + duration
    return [
        CalendarSlot(
            start=start_iso,
            end=end_iso,
            available=False,
            summary="Conflict with existing calendar event",
        ),
        CalendarSlot(
            start=alt_start.isoformat(),
            end=alt_end.isoformat(),
            available=True,
            summary="Suggested alternative (Free)",
        ),
    ]


def create_event(
    *,
    title: str,
    start_iso: str,
    end_iso: str,
    attendee_email: str | None = None,
    description: str = "",
    timezone: str | None = None,
    dry_run: bool | None = None,
) -> dict:
    """Create a calendar event ONLY after explicit HITL approval."""
    tz = timezone or settings.timezone

    if _is_dry_run(dry_run):
        record = {
            "mode": "dry_run",
            "created": True,
            "title": title,
            "start": start_iso,
            "end": end_iso,
            "timezone": tz,
            "attendee_email": attendee_email,
        }
        CREATED_EVENTS_LOG.append(record)
        return record

    service = _get_calendar_service()
    event_body: dict = {
        "summary": title,
        "description": description,
        "start": {"dateTime": start_iso, "timeZone": tz},
        "end": {"dateTime": end_iso, "timeZone": tz},
    }
    if attendee_email:
        event_body["attendees"] = [{"email": attendee_email}]

    created = service.events().insert(calendarId="primary", body=event_body).execute()
    return {
        "mode": "live",
        "created": True,
        "event_id": created.get("id"),
        "html_link": created.get("htmlLink"),
        "title": title,
        "start": start_iso,
        "end": end_iso,
    }
