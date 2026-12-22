"""Focused LangGraph routing, HITL pause/resume, and FastAPI flow tests."""

from __future__ import annotations

from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

import app.config as config_module
import app.graph as graph_module
import app.main as main_module
from app.graph import build_graph, route_after_classify
from app.schemas import DecisionRequest, EmailMessage
from app.tools import gcal_client, gmail_client


@pytest.fixture(autouse=True)
def force_dry_run(monkeypatch):
    """Ensure pytest always runs in DRY_RUN mode even when .env has live credentials."""
    dry_settings = replace(
        config_module.settings,
        dry_run=True,
        llm_provider="heuristic",
        openai_api_key="",
    )
    monkeypatch.setattr(config_module, "settings", dry_settings)
    monkeypatch.setattr(graph_module, "settings", dry_settings)
    monkeypatch.setattr(main_module, "settings", dry_settings)
    monkeypatch.setattr(gmail_client, "settings", dry_settings)
    monkeypatch.setattr(gcal_client, "settings", dry_settings)


def _clear_dry_run_logs():
    gmail_client.SENT_LOG.clear()
    gcal_client.CREATED_EVENTS_LOG.clear()


def test_route_after_classify_branches():
    assert (
        route_after_classify(
            {
                "triage": {
                    "category": "newsletter",
                    "urgency": "low",
                    "needs_reply": False,
                    "needs_calendar": False,
                    "summary": "Weekly digest",
                    "reasoning": "Unsubscribe link present.",
                }
            }
        )
        == "end"
    )
    assert (
        route_after_classify(
            {
                "triage": {
                    "category": "meeting_request",
                    "urgency": "medium",
                    "needs_reply": True,
                    "needs_calendar": True,
                    "summary": "Sync request",
                    "reasoning": "Asks for a meeting.",
                }
            }
        )
        == "resolve_calendar"
    )
    assert (
        route_after_classify(
            {
                "triage": {
                    "category": "urgent_reply",
                    "urgency": "high",
                    "needs_reply": True,
                    "needs_calendar": False,
                    "summary": "Staging 502",
                    "reasoning": "Urgent incident.",
                }
            }
        )
        == "draft_reply"
    )


def test_pause_and_approve_resume(tmp_path):
    _clear_dry_run_logs()
    graph, conn = build_graph(db_path=str(tmp_path / "test_checkpoints.db"))
    try:
        email = EmailMessage(
            thread_id="t-meet-free",
            sender="ananya.sharma@acme.example",
            subject="Architecture sync?",
            body="Can we meet on 2026-12-23 from 14:00 to 14:30 IST?",
            received_at="2026-12-22T10:00:00+05:30",
        )
        config = {"configurable": {"thread_id": email.thread_id}}

        graph.invoke({"thread_id": email.thread_id, "email": email.model_dump()}, config)
        snapshot = graph.get_state(config)

        # Graph MUST pause before execute_actions with zero side effects.
        assert "execute_actions" in snapshot.next
        assert snapshot.values["status"] == "awaiting_approval"
        assert snapshot.values["calendar_check"][0]["available"] is True
        assert gmail_client.SENT_LOG == []
        assert gcal_client.CREATED_EVENTS_LOG == []

        # Resume with explicit human approval.
        decision = DecisionRequest(decision="approve")
        graph.update_state(config, {"decision": decision.model_dump()})
        result = graph.invoke(None, config)

        assert result["status"] == "executed"
        assert result["execution_result"]["sent"] is True
        assert result["execution_result"]["calendar_created"] is True
        assert len(gmail_client.SENT_LOG) == 1
        assert len(gcal_client.CREATED_EVENTS_LOG) == 1
    finally:
        conn.close()


def test_edit_and_reject_decisions(tmp_path):
    _clear_dry_run_logs()
    graph, conn = build_graph(db_path=str(tmp_path / "test_edit_reject.db"))
    try:
        # 1. Busy meeting -> edit reply body
        busy_email = EmailMessage(
            thread_id="t-meet-busy",
            sender="rohan.verma@partner.example",
            subject="Q1 roadmap check-in",
            body="Are you free on 2026-12-23 from 11:00 to 11:30 IST?",
            received_at="2026-12-22T11:00:00+05:30",
        )
        cfg_busy = {"configurable": {"thread_id": busy_email.thread_id}}
        graph.invoke({"thread_id": busy_email.thread_id, "email": busy_email.model_dump()}, cfg_busy)
        snap = graph.get_state(cfg_busy)
        assert snap.values["calendar_check"][0]["available"] is False
        assert snap.values["calendar_check"][1]["available"] is True

        custom_body = "Hi Rohan, let's meet at 12:30 IST instead."
        graph.update_state(
            cfg_busy,
            {"decision": DecisionRequest(decision="edit", edited_reply_body=custom_body).model_dump()},
        )
        res_edit = graph.invoke(None, cfg_busy)
        assert res_edit["status"] == "executed"
        assert gmail_client.SENT_LOG[-1]["body"] == custom_body

        # 2. Urgent email -> reject
        urgent_email = EmailMessage(
            thread_id="t-urgent-reject",
            sender="priya.nair@acme.example",
            subject="URGENT: Staging webhook returning 502",
            body="Can you confirm if you deployed today?",
            received_at="2026-12-22T12:00:00+05:30",
        )
        cfg_urgent = {"configurable": {"thread_id": urgent_email.thread_id}}
        graph.invoke({"thread_id": urgent_email.thread_id, "email": urgent_email.model_dump()}, cfg_urgent)
        sent_before = len(gmail_client.SENT_LOG)
        graph.update_state(
            cfg_urgent,
            {"decision": DecisionRequest(decision="reject", notes="Handled on Slack").model_dump()},
        )
        res_reject = graph.invoke(None, cfg_urgent)
        assert res_reject["status"] == "rejected"
        assert len(gmail_client.SENT_LOG) == sent_before
    finally:
        conn.close()


def test_fastapi_endpoints_dry_run(tmp_path):
    _clear_dry_run_logs()
    graph, conn = build_graph(db_path=str(tmp_path / "api_checkpoints.db"))
    main_module.graph = graph
    main_module.db_conn = conn
    try:
        client = TestClient(main_module.app)

        run_resp = client.post("/triage/run")
        assert run_resp.status_code == 200
        run_data = run_resp.json()
        assert run_data["dry_run"] is True
        assert run_data["timezone"] == "Asia/Kolkata"
        assert run_data["processed"] == 4
        assert "thread-newsletter-1" in run_data["skipped"]
        assert "thread-meet-free" in run_data["paused_for_approval"]
        assert "thread-meet-busy" in run_data["paused_for_approval"]
        assert "thread-urgent-1" in run_data["paused_for_approval"]

        pending_resp = client.get("/triage/pending")
        assert pending_resp.status_code == 200
        pending_ids = [item["thread_id"] for item in pending_resp.json()]
        assert len(pending_ids) == 3

        decide_resp = client.post(
            "/triage/thread-meet-free/decide",
            json={"decision": "approve"},
        )
        assert decide_resp.status_code == 200
        assert decide_resp.json()["status"] == "executed"
        assert decide_resp.json()["execution_result"]["sent"] is True
        assert decide_resp.json()["execution_result"]["calendar_created"] is True

        # Second decide attempt must return 409 because the thread is no longer paused.
        conflict_resp = client.post(
            "/triage/thread-meet-free/decide",
            json={"decision": "approve"},
        )
        assert conflict_resp.status_code == 409

        # Unbounded max_results must be rejected (422).
        bad_limit_resp = client.post("/triage/run?max_results=999")
        assert bad_limit_resp.status_code == 422

        # Logout must clear pending checkpoints so switching accounts never leaks threads.
        logout_resp = client.post("/auth/logout")
        assert logout_resp.status_code == 200
        assert client.get("/triage/pending").json() == []
    finally:
        conn.close()
        main_module.graph = None
        main_module.db_conn = None


def test_send_reply_strips_crlf_headers():
    _clear_dry_run_logs()
    res = gmail_client.send_reply(
        thread_id="t-crlf",
        to="victim@example.com\r\nBcc: attacker@evil.com",
        subject="Hello\r\nX-Injected: true",
        body="Safe body",
        dry_run=True,
    )
    assert "\r" not in res["to"] and "\n" not in res["to"]
    assert "\r" not in res["subject"] and "\n" not in res["subject"]
