"""FastAPI entrypoint exposing the Email & Calendar Triage HITL workflow."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.graph import build_graph, clear_checkpoints, list_thread_ids
from app.schemas import (
    CalendarSlot,
    DecisionRequest,
    DecisionResponse,
    DraftAction,
    EmailTriage,
    PendingItem,
    TriageRunResponse,
)
from app.tools import gmail_client

graph = None
db_conn = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global graph, db_conn
    graph, db_conn = build_graph()
    try:
        yield
    finally:
        if db_conn is not None:
            db_conn.close()


app = FastAPI(
    title="Personal Email & Calendar Triage Assistant",
    description=(
        "Stateful LangGraph agent that triages unread Gmail threads, checks Google Calendar "
        "availability, drafts replies, and pauses for human-in-the-loop approval."
    ),
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.allowed_origins),
    allow_origin_regex=r"^(https?://(localhost|127\.0\.0\.1)(:\d+)?|https://morning-coffee[a-zA-Z0-9-]*\.vercel\.app)$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _get_graph():
    global graph, db_conn
    if graph is None or db_conn is None:
        graph, db_conn = build_graph()
    return graph, db_conn


@app.get("/health")
def health() -> dict:
    profile = gmail_client.get_user_profile()
    return {
        "status": "ok",
        "dry_run": settings.dry_run,
        "timezone": settings.timezone,
        "connected": profile["connected"],
        "email_address": profile["email_address"],
        "display_name": profile["display_name"],
        "avatar_url": profile["avatar_url"],
    }


@app.post("/auth/connect")
def connect_email() -> dict:
    """Trigger Google OAuth sign-in when the user clicks Connect Your Email."""
    profile = gmail_client.connect_account()
    return {
        "status": "ok",
        "connected": profile["connected"],
        "email_address": profile["email_address"],
        "display_name": profile["display_name"],
        "avatar_url": profile["avatar_url"],
    }


@app.post("/auth/logout")
def logout_email() -> dict:
    """Log out by removing the local OAuth token and clearing cached profile & checkpoint state."""
    gmail_client.disconnect_account()
    _, conn = _get_graph()
    clear_checkpoints(conn)
    return {"status": "ok", "connected": False}


@app.post("/triage/run", response_model=TriageRunResponse)
def run_triage(max_results: int = Query(default=10, ge=1, le=25)) -> TriageRunResponse:
    """Fetch unread threads and run the graph until each actionable thread pauses for approval."""
    active_graph, _ = _get_graph()
    emails = gmail_client.fetch_unread_threads(max_results=max_results)

    paused: list[str] = []
    skipped: list[str] = []

    for email in emails:
        config = {"configurable": {"thread_id": email.thread_id}}
        snapshot = active_graph.get_state(config)
        # Skip threads already paused or completed so re-running is idempotent.
        if snapshot.values:
            if "execute_actions" in snapshot.next:
                paused.append(email.thread_id)
            else:
                skipped.append(email.thread_id)
            continue

        active_graph.invoke({"thread_id": email.thread_id, "email": email.model_dump()}, config)
        post_snapshot = active_graph.get_state(config)
        if "execute_actions" in post_snapshot.next:
            paused.append(email.thread_id)
        else:
            skipped.append(email.thread_id)

    return TriageRunResponse(
        dry_run=settings.dry_run,
        timezone=settings.timezone,
        processed=len(emails),
        paused_for_approval=paused,
        skipped=skipped,
    )


@app.get("/triage/pending", response_model=list[PendingItem])
def get_pending() -> list[PendingItem]:
    """List all threads currently paused at the HITL approval gate."""
    active_graph, conn = _get_graph()
    items: list[PendingItem] = []

    for thread_id in list_thread_ids(conn):
        snapshot = active_graph.get_state({"configurable": {"thread_id": thread_id}})
        if "execute_actions" not in snapshot.next:
            continue

        values = snapshot.values
        email_data = values["email"]
        items.append(
            PendingItem(
                thread_id=thread_id,
                sender=email_data["sender"],
                subject=email_data["subject"],
                received_at=email_data.get("received_at", ""),
                triage=EmailTriage.model_validate(values["triage"]),
                calendar_check=[
                    CalendarSlot.model_validate(s) for s in values.get("calendar_check", [])
                ],
                draft=DraftAction.model_validate(values["draft"]),
                status=values.get("status", "awaiting_approval"),
            )
        )
    return items


@app.post("/triage/{thread_id}/decide", response_model=DecisionResponse)
def decide(thread_id: str, request: DecisionRequest) -> DecisionResponse:
    """Approve, edit, or reject a paused thread to resume execution."""
    active_graph, _ = _get_graph()
    config = {"configurable": {"thread_id": thread_id}}
    snapshot = active_graph.get_state(config)

    if not snapshot.values:
        raise HTTPException(status_code=404, detail=f"Thread '{thread_id}' not found.")
    if "execute_actions" not in snapshot.next:
        raise HTTPException(
            status_code=409,
            detail=f"Thread '{thread_id}' is not paused awaiting approval.",
        )

    active_graph.update_state(config, {"decision": request.model_dump()})
    result = active_graph.invoke(None, config)

    return DecisionResponse(
        thread_id=thread_id,
        decision=request.decision,
        status=result.get("status", "completed"),
        execution_result=result.get("execution_result", {}),
    )
