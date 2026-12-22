"""LangGraph workflow with SQLite checkpointing and HITL approval gate."""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path
from typing import Literal, TypedDict

from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, StateGraph

from app.config import settings
from app.prompts import DRAFT_SYSTEM_PROMPT, TRIAGE_SYSTEM_PROMPT, wrap_untrusted_email
from app.schemas import CalendarSlot, DecisionRequest, DraftAction, EmailMessage, EmailTriage
from app.tools import gcal_client, gmail_client


class TriageState(TypedDict, total=False):
    """Shared state persisted to SQLite between HITL pause and resume."""

    thread_id: str
    email: dict
    triage: dict
    calendar_check: list[dict]
    draft: dict
    decision: dict
    execution_result: dict
    status: str


_TIME_WINDOW_RE = re.compile(
    r"(\d{4}-\d{2}-\d{2})\s+(?:from\s+)?(\d{2}:\d{2})\s+(?:to|-)\s+(\d{2}:\d{2})"
)


def _heuristic_classify(email: EmailMessage) -> EmailTriage:
    """Deterministic fallback classifier used in DRY_RUN mode (or without an API key)."""
    text = f"{email.subject} {email.body}".lower()

    if any(kw in text for kw in ("newsletter", "digest", "unsubscribe")):
        return EmailTriage(
            category="newsletter",
            urgency="low",
            needs_reply=False,
            needs_calendar=False,
            summary=f"Newsletter: {email.subject}",
            reasoning="Contains digest/unsubscribe indicators; no action required.",
        )

    if any(kw in text for kw in ("viagra", "lottery", "wire transfer", "claim your prize")):
        return EmailTriage(
            category="spam",
            urgency="low",
            needs_reply=False,
            needs_calendar=False,
            summary=f"Spam: {email.subject}",
            reasoning="Matches common unsolicited spam keywords.",
        )

    if any(kw in text for kw in ("meet", "sync", "call", "schedule", "check-in", "calendar")):
        match = _TIME_WINDOW_RE.search(email.body)
        if match:
            date_str, start_t, end_t = match.groups()
            start_iso = f"{date_str}T{start_t}:00+05:30"
            end_iso = f"{date_str}T{end_t}:00+05:30"
        else:
            start_iso = "2026-12-23T15:00:00+05:30"
            end_iso = "2026-12-23T15:30:00+05:30"

        return EmailTriage(
            category="meeting_request",
            urgency="medium",
            needs_reply=True,
            needs_calendar=True,
            summary=f"Meeting request from {email.sender}: {email.subject}",
            proposed_meeting_start=start_iso,
            proposed_meeting_end=end_iso,
            proposed_meeting_title=email.subject.rstrip("?"),
            reasoning="Sender asks to schedule a meeting; checking calendar availability.",
        )

    if any(kw in text for kw in ("urgent", "asap", "502", "outage", "deadline", "confirm")):
        return EmailTriage(
            category="urgent_reply",
            urgency="high",
            needs_reply=True,
            needs_calendar=False,
            summary=f"Urgent reply needed: {email.subject}",
            reasoning="Time-sensitive request requiring a direct human-reviewed reply.",
        )

    return EmailTriage(
        category="fyi",
        urgency="low",
        needs_reply=False,
        needs_calendar=False,
        summary=f"FYI: {email.subject}",
        reasoning="Informational email with no explicit action or meeting request.",
    )


def _get_chat_model(temperature: float = 0.0):
    """Return the configured LLM client (Ollama, OpenAI), or None for heuristic mode."""
    provider = settings.llm_provider
    if provider == "heuristic" or settings.dry_run:
        return None

    if provider == "ollama":
        from langchain_ollama import ChatOllama

        return ChatOllama(
            model=settings.ollama_model,
            base_url=settings.ollama_base_url,
            temperature=temperature,
        )

    if provider == "openai" or (not provider and settings.openai_api_key):
        from langchain_openai import ChatOpenAI

        return ChatOpenAI(
            model=settings.openai_model,
            api_key=settings.openai_api_key,
            temperature=temperature,
        )

    return None


def _llm_classify(email: EmailMessage, llm) -> EmailTriage:
    """Classify an email with structured Pydantic output using delimiter wrapping."""
    from datetime import datetime
    from zoneinfo import ZoneInfo

    from langchain_core.messages import HumanMessage, SystemMessage

    now_str = datetime.now(ZoneInfo(settings.timezone)).isoformat(timespec="minutes")
    structured_llm = llm.with_structured_output(EmailTriage)
    wrapped = wrap_untrusted_email(
        sender=email.sender,
        subject=email.subject,
        body=email.body,
        received_at=email.received_at,
    )
    system_prompt = (
        TRIAGE_SYSTEM_PROMPT.format(timezone=settings.timezone)
        + f"\nCurrent local date/time: {now_str} ({settings.timezone})."
    )
    return structured_llm.invoke(
        [
            SystemMessage(content=system_prompt),
            HumanMessage(content=wrapped),
        ]
    )


def _build_draft_body(
    email: EmailMessage,
    triage: EmailTriage,
    slots: list[CalendarSlot],
) -> tuple[str, bool, CalendarSlot | None]:
    """Compose a context-aware draft reply and decide whether a calendar event is proposed."""
    sender_name = email.sender.split("@")[0].replace(".", " ").title()

    if triage.needs_calendar and slots:
        primary = slots[0]
        if primary.available:
            body = (
                f"Hi {sender_name},\n\n"
                f"Thanks for reaching out about '{email.subject}'. "
                f"I checked my calendar and I am free from {primary.start} to {primary.end} ({settings.timezone}). "
                "Let me know if you'd like me to go ahead and send a calendar invite.\n\n"
                "Best regards"
            )
            return body, True, primary

        alt = slots[1] if len(slots) > 1 else None
        if alt and alt.available:
            body = (
                f"Hi {sender_name},\n\n"
                f"Thanks for reaching out. Unfortunately I have a conflict during "
                f"{primary.start} to {primary.end} ({primary.summary or 'Busy'}). "
                f"Would {alt.start} to {alt.end} ({settings.timezone}) work instead?\n\n"
                "Best regards"
            )
            return body, True, alt

        body = (
            f"Hi {sender_name},\n\n"
            f"Thanks for reaching out. I have a conflict during {primary.start} to {primary.end}. "
            "Could you share a couple of alternative times that work for you?\n\n"
            "Best regards"
        )
        return body, False, None

    if triage.category == "urgent_reply":
        body = (
            f"Hi {sender_name},\n\n"
            f"Thanks for flagging '{email.subject}'. I'm looking into this now and will follow up "
            "with a status update shortly.\n\n"
            "Best regards"
        )
        return body, False, None

    body = (
        f"Hi {sender_name},\n\n"
        f"Thanks for your email regarding '{email.subject}'. I'll review and get back to you soon.\n\n"
        "Best regards"
    )
    return body, False, None


def _llm_draft_body(
    email: EmailMessage,
    triage: EmailTriage,
    slots: list[CalendarSlot],
    llm,
) -> str:
    """Draft a reply via LLM using delimiter-wrapped untrusted email content."""
    from langchain_core.messages import HumanMessage, SystemMessage

    wrapped = wrap_untrusted_email(
        sender=email.sender,
        subject=email.subject,
        body=email.body,
        received_at=email.received_at,
    )
    slot_summary = "\n".join(
        f"- {s.start} to {s.end} | available={s.available} | note={s.summary or 'n/a'}"
        for s in slots
    ) or "None"
    prompt = (
        f"{wrapped}\n\n"
        f"Triage summary: {triage.summary}\n"
        f"Calendar availability:\n{slot_summary}\n\n"
        "Write only the email body text."
    )
    response = llm.invoke(
        [
            SystemMessage(content=DRAFT_SYSTEM_PROMPT.format(timezone=settings.timezone)),
            HumanMessage(content=prompt),
        ]
    )
    return str(response.content).strip()


# ---------------------------------------------------------------------------
# LangGraph Nodes
# ---------------------------------------------------------------------------


def fetch_emails(state: TriageState) -> TriageState:
    """Ensure the target email thread is loaded into graph state."""
    if state.get("email"):
        return {"email": state["email"], "status": "fetched"}

    thread_id = state["thread_id"]
    threads = gmail_client.fetch_unread_threads(max_results=20)
    for msg in threads:
        if msg.thread_id == thread_id:
            return {"email": msg.model_dump(), "status": "fetched"}

    raise ValueError(f"Email thread '{thread_id}' not found among unread threads.")


def classify_email(state: TriageState) -> TriageState:
    """Classify the email into a validated EmailTriage Pydantic schema."""
    email = EmailMessage.model_validate(state["email"])
    llm = _get_chat_model(temperature=0.0)
    if llm is not None:
        triage = _llm_classify(email, llm)
    else:
        triage = _heuristic_classify(email)

    status = "triaged" if triage.needs_reply else "skipped"
    return {"triage": triage.model_dump(), "status": status}


def resolve_calendar(state: TriageState) -> TriageState:
    """Check free/busy availability for meeting requests."""
    triage = EmailTriage.model_validate(state["triage"])
    start_iso = triage.proposed_meeting_start or "2026-12-23T15:00:00+05:30"
    end_iso = triage.proposed_meeting_end or "2026-12-23T15:30:00+05:30"
    slots = gcal_client.check_free_busy(start_iso=start_iso, end_iso=end_iso)
    return {"calendar_check": [slot.model_dump() for slot in slots]}


def draft_reply(state: TriageState) -> TriageState:
    """Create a DraftAction and prepare the state to pause before execute_actions."""
    email = EmailMessage.model_validate(state["email"])
    triage = EmailTriage.model_validate(state["triage"])
    slots = [CalendarSlot.model_validate(s) for s in state.get("calendar_check", [])]

    body, create_event, chosen_slot = _build_draft_body(email, triage, slots)
    llm = _get_chat_model(temperature=0.2)
    if llm is not None:
        body = _llm_draft_body(email, triage, slots, llm)

    subject = email.subject if email.subject.lower().startswith("re:") else f"Re: {email.subject}"
    draft = DraftAction(
        thread_id=email.thread_id,
        email_to=email.sender,
        email_subject=subject,
        email_body=body,
        create_calendar_event=create_event,
        calendar_event_title=(triage.proposed_meeting_title or email.subject) if create_event else None,
        calendar_slot=chosen_slot,
    )
    return {"draft": draft.model_dump(), "status": "awaiting_approval"}


def execute_actions(state: TriageState) -> TriageState:
    """Execute outbound side effects ONLY after explicit human approval.

    This node sits behind LangGraph's `interrupt_before=["execute_actions"]` gate.
    """
    decision_data = state.get("decision")
    if not decision_data:
        raise ValueError("Refusing to execute actions without an explicit human decision.")

    decision = DecisionRequest.model_validate(decision_data)
    if decision.decision == "reject":
        return {
            "status": "rejected",
            "execution_result": {
                "sent": False,
                "calendar_created": False,
                "reason": decision.notes or "Rejected by user.",
            },
        }

    draft = DraftAction.model_validate(state["draft"])
    final_body = decision.edited_reply_body or draft.email_body
    final_subject = decision.edited_subject or draft.email_subject
    final_slot = decision.edited_slot or draft.calendar_slot

    email_result = gmail_client.send_reply(
        thread_id=draft.thread_id,
        to=draft.email_to,
        subject=final_subject,
        body=final_body,
    )

    calendar_result = None
    if draft.create_calendar_event and final_slot is not None:
        calendar_result = gcal_client.create_event(
            title=draft.calendar_event_title or final_subject,
            start_iso=final_slot.start,
            end_iso=final_slot.end,
            attendee_email=draft.email_to,
            description=f"Scheduled via EmailAssistant for thread {draft.thread_id}",
        )

    return {
        "status": "executed",
        "execution_result": {
            "sent": True,
            "email": email_result,
            "calendar_created": calendar_result is not None,
            "calendar": calendar_result,
        },
    }


def route_after_classify(state: TriageState) -> Literal["resolve_calendar", "draft_reply", "end"]:
    """Conditional edge: skip non-actionable emails, check calendar for meetings."""
    triage = EmailTriage.model_validate(state["triage"])
    if not triage.needs_reply:
        return "end"
    if triage.needs_calendar:
        return "resolve_calendar"
    return "draft_reply"


# ---------------------------------------------------------------------------
# Graph & Checkpointer Factory
# ---------------------------------------------------------------------------


def build_graph(db_path: str | None = None):
    """Compile the LangGraph workflow with a SQLite checkpointer and HITL gate."""
    target_path = Path(db_path or settings.checkpoint_db_path)
    target_path.parent.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(str(target_path), check_same_thread=False, timeout=30.0)
    conn.execute("PRAGMA journal_mode=WAL;")
    checkpointer = SqliteSaver(conn)

    workflow = StateGraph(TriageState)
    workflow.add_node("fetch_emails", fetch_emails)
    workflow.add_node("classify_email", classify_email)
    workflow.add_node("resolve_calendar", resolve_calendar)
    workflow.add_node("draft_reply", draft_reply)
    workflow.add_node("execute_actions", execute_actions)

    workflow.add_edge(START, "fetch_emails")
    workflow.add_edge("fetch_emails", "classify_email")
    workflow.add_conditional_edges(
        "classify_email",
        route_after_classify,
        {
            "resolve_calendar": "resolve_calendar",
            "draft_reply": "draft_reply",
            "end": END,
        },
    )
    workflow.add_edge("resolve_calendar", "draft_reply")
    workflow.add_edge("draft_reply", "execute_actions")
    workflow.add_edge("execute_actions", END)

    graph = workflow.compile(
        checkpointer=checkpointer,
        interrupt_before=["execute_actions"],
    )
    return graph, conn


def list_thread_ids(conn: sqlite3.Connection) -> list[str]:
    """Return all thread_ids currently stored in the LangGraph SQLite checkpointer."""
    cursor = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='checkpoints'"
    )
    if cursor.fetchone() is None:
        return []
    rows = conn.execute("SELECT DISTINCT thread_id FROM checkpoints ORDER BY thread_id").fetchall()
    return [row[0] for row in rows]


def clear_checkpoints(conn: sqlite3.Connection) -> None:
    """Clear stored checkpoint state on logout so switching accounts never leaks pending threads."""
    for table in ("checkpoints", "writes"):
        cursor = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name=?", (table,)
        )
        if cursor.fetchone() is not None:
            conn.execute(f"DELETE FROM {table}")
    conn.commit()
