"""Pydantic v2 schemas for email triage, calendar slots, drafts, and HITL decisions."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class CalendarSlot(BaseModel):
    """A candidate or confirmed calendar time window in ISO-8601 format."""

    start: str = Field(..., description="ISO-8601 start timestamp with timezone offset.")
    end: str = Field(..., description="ISO-8601 end timestamp with timezone offset.")
    available: bool = Field(
        default=True,
        description="Whether the user's primary calendar is free during this slot.",
    )
    summary: str | None = Field(
        default=None,
        description="Optional human-readable note (e.g., conflict title or 'Free').",
    )

    @model_validator(mode="after")
    def validate_chronology(self) -> CalendarSlot:
        start_dt = datetime.fromisoformat(self.start)
        end_dt = datetime.fromisoformat(self.end)
        if end_dt <= start_dt:
            raise ValueError("CalendarSlot.end must be strictly after CalendarSlot.start.")
        return self


class EmailTriage(BaseModel):
    """Structured classification produced for a single unread email thread."""

    category: Literal["meeting_request", "urgent_reply", "fyi", "newsletter", "spam"]
    urgency: Literal["high", "medium", "low"]
    needs_reply: bool
    needs_calendar: bool = False
    summary: str = Field(..., min_length=1, max_length=300)
    proposed_meeting_start: str | None = Field(
        default=None,
        description="ISO-8601 start time if the sender requested a specific slot.",
    )
    proposed_meeting_end: str | None = Field(
        default=None,
        description="ISO-8601 end time if the sender requested a specific slot.",
    )
    proposed_meeting_title: str | None = Field(
        default=None,
        description="Suggested calendar event title for meeting requests.",
    )
    reasoning: str = Field(..., min_length=1, max_length=400)


class DraftAction(BaseModel):
    """Proposed outbound side effects held at the HITL approval gate."""

    thread_id: str
    email_to: str
    email_subject: str
    email_body: str = Field(..., min_length=1)
    create_calendar_event: bool = False
    calendar_event_title: str | None = None
    calendar_slot: CalendarSlot | None = None

    @model_validator(mode="after")
    def validate_calendar_fields(self) -> DraftAction:
        if self.create_calendar_event and self.calendar_slot is None:
            raise ValueError("calendar_slot is required when create_calendar_event is True.")
        return self


class DecisionRequest(BaseModel):
    """Human decision submitted to resume a paused LangGraph thread."""

    decision: Literal["approve", "edit", "reject"]
    edited_reply_body: str | None = Field(
        default=None,
        description="Replacement email body required when decision is 'edit' (unless edited_slot is set).",
    )
    edited_subject: str | None = Field(
        default=None,
        description="Optional replacement subject when decision is 'edit'.",
    )
    edited_slot: CalendarSlot | None = Field(
        default=None,
        description="Optional replacement calendar slot when decision is 'edit'.",
    )
    notes: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_edit_payload(self) -> DecisionRequest:
        if self.decision == "edit":
            has_edit = any(
                value is not None
                for value in (self.edited_reply_body, self.edited_subject, self.edited_slot)
            )
            if not has_edit:
                raise ValueError(
                    "Decision 'edit' requires at least one of edited_reply_body, edited_subject, or edited_slot."
                )
        return self


class EmailMessage(BaseModel):
    """Normalized representation of an unread Gmail thread."""

    thread_id: str
    sender: str
    subject: str
    body: str
    received_at: str


class PendingItem(BaseModel):
    """API view of a thread currently paused at the HITL approval gate."""

    thread_id: str
    sender: str
    subject: str
    received_at: str = ""
    triage: EmailTriage
    calendar_check: list[CalendarSlot] = Field(default_factory=list)
    draft: DraftAction
    status: str = "awaiting_approval"


class TriageRunResponse(BaseModel):
    """Summary returned by POST /triage/run."""

    dry_run: bool
    timezone: str
    processed: int
    paused_for_approval: list[str]
    skipped: list[str]


class DecisionResponse(BaseModel):
    """Result returned by POST /triage/{thread_id}/decide."""

    thread_id: str
    decision: str
    status: str
    execution_result: dict
