"""Gmail API wrapper with a realistic DRY_RUN mock mode."""

from __future__ import annotations

import base64
from email.mime.text import MIMEText
from pathlib import Path

from app.config import settings
from app.schemas import EmailMessage

SCOPES = [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/userinfo.profile",
]

# In-memory audit log used when DRY_RUN=true (easy to inspect in tests & demos).
SENT_LOG: list[dict] = []
_CACHED_USER_PROFILE: dict | None = None

MOCK_EMAILS: list[EmailMessage] = [
    EmailMessage(
        thread_id="thread-meet-free",
        sender="ananya.sharma@acme.example",
        subject="Architecture sync this Wednesday?",
        body=(
            "Hi! Could we meet on 2026-12-23 from 14:00 to 14:30 IST (+05:30) "
            "to walk through the API gateway design?"
        ),
        received_at="2026-12-22T10:15:00+05:30",
    ),
    EmailMessage(
        thread_id="thread-meet-busy",
        sender="rohan.verma@partner.example",
        subject="Q1 roadmap check-in",
        body=(
            "Hey, are you free on 2026-12-23 from 11:00 to 11:30 IST (+05:30) "
            "for a quick Q1 roadmap check-in?"
        ),
        received_at="2026-12-22T11:05:00+05:30",
    ),
    EmailMessage(
        thread_id="thread-urgent-1",
        sender="priya.nair@acme.example",
        subject="URGENT: Staging webhook returning 502",
        body=(
            "Hi, the staging payment webhook started returning 502s 20 minutes ago. "
            "Can you confirm if you deployed a config change today?"
        ),
        received_at="2026-12-22T12:40:00+05:30",
    ),
    EmailMessage(
        thread_id="thread-newsletter-1",
        sender="digest@techweekly.example",
        subject="Weekly Tech Digest: Python 3.13 & AI Engineering",
        body=(
            "Welcome to this week's newsletter! Top stories: faster GIL-free builds, "
            "practical agent evaluation patterns, and open-source tools. Unsubscribe anytime."
        ),
        received_at="2026-12-22T09:00:00+05:30",
    ),
]


def _is_dry_run(dry_run: bool | None) -> bool:
    return settings.dry_run if dry_run is None else dry_run


def _get_gmail_service():
    """Authenticate via OAuth 2.0 and return a Gmail API resource."""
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
        global _CACHED_USER_PROFILE
        _CACHED_USER_PROFILE = None

    return build("gmail", "v1", credentials=creds)


def _extract_body(payload: dict) -> str:
    """Best-effort plain-text extraction from a Gmail message payload."""
    if payload.get("mimeType") == "text/plain" and payload.get("body", {}).get("data"):
        return base64.urlsafe_b64decode(payload["body"]["data"]).decode("utf-8", errors="replace")

    for part in payload.get("parts", []) or []:
        if part.get("mimeType") == "text/plain" and part.get("body", {}).get("data"):
            return base64.urlsafe_b64decode(part["body"]["data"]).decode("utf-8", errors="replace")
    return ""


def get_user_profile(dry_run: bool | None = None) -> dict:
    """Return active Gmail address, display name, and Google profile photo without OAuth popup."""
    global _CACHED_USER_PROFILE
    if _is_dry_run(dry_run):
        return {
            "connected": True,
            "email_address": "demo@dryrun.local",
            "display_name": "Demo",
            "avatar_url": None,
        }
    if _CACHED_USER_PROFILE is not None:
        return _CACHED_USER_PROFILE

    token_path = Path(settings.google_token_file)
    if not token_path.exists():
        return {
            "connected": False,
            "email_address": None,
            "display_name": None,
            "avatar_url": None,
        }

    try:
        import json
        import urllib.request

        from google.auth.transport.requests import Request
        from google.oauth2.credentials import Credentials
        from googleapiclient.discovery import build

        # Load with whatever scopes are already in token.json so existing tokens still work.
        creds = Credentials.from_authorized_user_file(str(token_path))
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
            token_path.write_text(creds.to_json(), encoding="utf-8")
        if not creds or not creds.valid:
            return {
                "connected": False,
                "email_address": None,
                "display_name": None,
                "avatar_url": None,
            }

        email_address = None
        display_name = None
        avatar_url = None

        # Fetch Google profile picture & display name when userinfo.profile scope is granted.
        try:
            req = urllib.request.Request(
                "https://www.googleapis.com/oauth2/v2/userinfo",
                headers={"Authorization": f"Bearer {creds.token}"},
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                info = json.loads(resp.read().decode("utf-8"))
                email_address = info.get("email") or email_address
                display_name = info.get("given_name") or info.get("name")
                avatar_url = info.get("picture")
        except Exception:
            pass

        if not email_address:
            service = build("gmail", "v1", credentials=creds)
            profile = service.users().getProfile(userId="me").execute()
            email_address = profile.get("emailAddress") or "Connected Gmail"

        profile_data = {
            "connected": True,
            "email_address": email_address,
            "display_name": display_name,
            "avatar_url": avatar_url,
        }
        # Only cache once avatar_url is populated so re-authorizing picks up the photo immediately.
        if avatar_url:
            _CACHED_USER_PROFILE = profile_data
        return profile_data
    except Exception:
        return {
            "connected": False,
            "email_address": None,
            "display_name": None,
            "avatar_url": None,
        }


def connect_account(dry_run: bool | None = None) -> dict:
    """Trigger interactive Google OAuth sign-in and return the connected profile."""
    if not _is_dry_run(dry_run):
        _get_gmail_service()
    return get_user_profile(dry_run=dry_run)


def disconnect_account() -> None:
    """Remove local OAuth token and clear cached profile so the user is logged out."""
    global _CACHED_USER_PROFILE
    _CACHED_USER_PROFILE = None
    token_path = Path(settings.google_token_file)
    if token_path.exists():
        token_path.unlink()


def get_connected_email(dry_run: bool | None = None) -> str:
    """Return the active Gmail address without triggering an interactive OAuth popup."""
    return get_user_profile(dry_run=dry_run)["email_address"]


def fetch_unread_threads(max_results: int = 10, dry_run: bool | None = None) -> list[EmailMessage]:
    """Fetch unread email threads from Gmail (or return mock data in DRY_RUN mode)."""
    if _is_dry_run(dry_run):
        return MOCK_EMAILS[:max_results]

    service = _get_gmail_service()
    response = (
        service.users()
        .threads()
        .list(userId="me", q="is:unread", maxResults=max_results)
        .execute()
    )
    threads = response.get("threads", [])
    messages: list[EmailMessage] = []

    for item in threads:
        thread = service.users().threads().get(userId="me", id=item["id"], format="full").execute()
        if not thread.get("messages"):
            continue
        latest = thread["messages"][-1]
        headers = {h["name"].lower(): h["value"] for h in latest["payload"].get("headers", [])}
        messages.append(
            EmailMessage(
                thread_id=item["id"],
                sender=headers.get("from", "unknown"),
                subject=headers.get("subject", "(No subject)"),
                body=_extract_body(latest["payload"]) or latest.get("snippet", ""),
                received_at=headers.get("date", ""),
            )
        )
    return messages


def _strip_header_newlines(value: str) -> str:
    """Prevent CRLF email header injection by removing CR/LF characters."""
    return value.replace("\r", " ").replace("\n", " ").strip()


def send_reply(
    *,
    thread_id: str,
    to: str,
    subject: str,
    body: str,
    dry_run: bool | None = None,
) -> dict:
    """Send an email reply ONLY after explicit HITL approval."""
    clean_to = _strip_header_newlines(to)
    clean_subject = _strip_header_newlines(subject)
    reply_subject = clean_subject if clean_subject.lower().startswith("re:") else f"Re: {clean_subject}"

    if _is_dry_run(dry_run):
        record = {
            "mode": "dry_run",
            "sent": True,
            "thread_id": thread_id,
            "to": clean_to,
            "subject": reply_subject,
            "body": body,
        }
        SENT_LOG.append(record)
        return record

    service = _get_gmail_service()
    mime = MIMEText(body)
    mime["to"] = clean_to
    mime["subject"] = reply_subject
    raw = base64.urlsafe_b64encode(mime.as_bytes()).decode("utf-8")

    result = (
        service.users()
        .messages()
        .send(userId="me", body={"raw": raw, "threadId": thread_id})
        .execute()
    )
    return {
        "mode": "live",
        "sent": True,
        "thread_id": thread_id,
        "message_id": result.get("id"),
        "to": clean_to,
        "subject": reply_subject,
    }
