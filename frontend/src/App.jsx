import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  LogOut,
  Menu,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  User,
  X,
  XCircle,
} from "lucide-react";
import { api } from "./api.js";

function CoffeeMailLogo({ size = 36 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 50 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Mug body */}
      <path
        d="M6 10.5C6 8.8 7.3 7.5 9 7.5H33C34.7 7.5 36 8.8 36 10.5V21C36 30.2 29.8 36.5 21 36.5C12.2 36.5 6 30.2 6 21V10.5Z"
        stroke="currentColor"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Mug handle */}
      <path
        d="M36 13.5H38.5C42.9 13.5 46 16.6 46 21C46 25.4 42.9 28.5 38.5 28.5H34.5"
        stroke="currentColor"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Envelope V-flap */}
      <path
        d="M7 10L18.8 21.4C20 22.6 22 22.6 23.2 21.4L35 10"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Bottom envelope fold lines */}
      <path
        d="M16.2 19L10.2 29.8"
        stroke="currentColor"
        strokeWidth="3.1"
        strokeLinecap="round"
      />
      <path
        d="M25.8 19L31.8 29.8"
        stroke="currentColor"
        strokeWidth="3.1"
        strokeLinecap="round"
      />
    </svg>
  );
}

function formatSlot(isoString, timezone = "Asia/Kolkata") {
  try {
    const dt = new Date(isoString);
    return dt.toLocaleString("en-IN", {
      timeZone: timezone,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return isoString;
  }
}

function formatReceivedAt(dateString, timezone = "Asia/Kolkata") {
  if (!dateString) return "";
  const dt = new Date(dateString);
  if (Number.isNaN(dt.getTime())) return dateString;
  return dt.toLocaleString("en-IN", {
    timeZone: timezone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function formatCategory(cat) {
  if (!cat) return "Email";
  return cat.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function extractFirstName(emailAddress) {
  if (!emailAddress || !emailAddress.includes("@")) return "there";
  const local = emailAddress.split("@")[0].replace(/[0-9._-]+/g, " ").trim();
  const first = local.split(/\s+/)[0] || "there";
  return first.charAt(0).toUpperCase() + first.slice(1);
}

export default function App() {
  const [health, setHealth] = useState(null);
  const [offlineError, setOfflineError] = useState("");
  const [pending, setPending] = useState([]);
  const [activeFilter, setActiveFilter] = useState("all");
  const [selectedId, setSelectedId] = useState(null);

  const [subjectDraft, setSubjectDraft] = useState("");
  const [bodyDraft, setBodyDraft] = useState("");
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [rejectNotes, setRejectNotes] = useState("");
  const [nameWarning, setNameWarning] = useState("");

  const [runningTriage, setRunningTriage] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState(null);

  const [railWidth, setRailWidth] = useState(255);
  const [listWidth, setListWidth] = useState(360);
  const [resizingPane, setResizingPane] = useState(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!nameWarning) return;
    const timer = setTimeout(() => setNameWarning(""), 4000);
    return () => clearTimeout(timer);
  }, [nameWarning]);

  useEffect(() => {
    if (!resizingPane) return;

    const handleMouseMove = (e) => {
      if (resizingPane === "rail") {
        const maxRail = Math.max(200, window.innerWidth - listWidth - 360);
        setRailWidth(Math.min(Math.max(e.clientX, 160), maxRail));
      } else if (resizingPane === "list") {
        const nextList = e.clientX - railWidth - 28;
        const maxList = Math.max(260, window.innerWidth - railWidth - 360);
        setListWidth(Math.min(Math.max(nextList, 220), maxList));
      }
    };

    const handleMouseUp = () => setResizingPane(null);

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [resizingPane, railWidth, listWidth]);

  const loadData = useCallback(async () => {
    try {
      const [h, items] = await Promise.all([api.health(), api.getPending()]);
      setHealth(h);
      setOfflineError("");
      setPending(items);
      setSelectedId((prev) => {
        if (prev && items.some((item) => item.thread_id === prev)) return prev;
        return items[0]?.thread_id ?? null;
      });
    } catch (err) {
      setOfflineError(err.message || "Could not reach backend API.");
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const counts = useMemo(() => {
    const highUrgency = pending.filter((i) => i.triage.urgency === "high").length;
    const meetings = pending.filter((i) => i.triage.needs_calendar).length;
    return {
      all: pending.length,
      awaiting: pending.length,
      high: highUrgency,
      meetings,
    };
  }, [pending]);

  const filteredItems = useMemo(() => {
    if (activeFilter === "high") {
      return pending.filter((i) => i.triage.urgency === "high");
    }
    if (activeFilter === "meetings") {
      return pending.filter((i) => i.triage.needs_calendar);
    }
    return pending;
  }, [pending, activeFilter]);

  // Keep selection inside the currently active filter
  useEffect(() => {
    if (filteredItems.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!filteredItems.some((item) => item.thread_id === selectedId)) {
      setSelectedId(filteredItems[0].thread_id);
    }
  }, [filteredItems, selectedId]);

  const selected = useMemo(
    () => filteredItems.find((item) => item.thread_id === selectedId) ?? null,
    [filteredItems, selectedId]
  );

  useEffect(() => {
    if (!selected) {
      setSubjectDraft("");
      setBodyDraft("");
      setSelectedSlot(null);
      setRejectNotes("");
      setNameWarning("");
      return;
    }
    setSubjectDraft(selected.draft.email_subject);
    setBodyDraft(selected.draft.email_body);
    setSelectedSlot(selected.draft.calendar_slot || null);
    setRejectNotes("");
    setNameWarning("");
  }, [selected]);

  const hasEdits = useMemo(() => {
    if (!selected) return false;
    const subjectChanged = subjectDraft !== selected.draft.email_subject;
    const bodyChanged = bodyDraft !== selected.draft.email_body;
    const origSlot = selected.draft.calendar_slot;
    const slotChanged =
      selectedSlot &&
      origSlot &&
      (selectedSlot.start !== origSlot.start || selectedSlot.end !== origSlot.end);
    return Boolean(subjectChanged || bodyChanged || slotChanged);
  }, [selected, subjectDraft, bodyDraft, selectedSlot]);

  const handleConnectEmail = async () => {
    setConnecting(true);
    try {
      await api.connect();
      setAvatarFailed(false);
      await loadData();
      showToast("success", "Email connected! Welcome to Morning Coffee.");
    } catch (err) {
      showToast("error", err.message || "Could not connect email.");
    } finally {
      setConnecting(false);
    }
  };

  useEffect(() => {
    if (!showLogoutConfirm) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") setShowLogoutConfirm(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showLogoutConfirm]);

  const handleLogout = async () => {
    setShowLogoutConfirm(false);
    try {
      await api.logout();
      setPending([]);
      setSelectedId(null);
      setHealth((prev) =>
        prev
          ? { ...prev, connected: false, email_address: null, display_name: null, avatar_url: null }
          : { status: "ok", dry_run: false, timezone: tz, connected: false }
      );
    } catch (err) {
      showToast("error", err.message || "Could not log out.");
    }
  };

  const handleRunTriage = async () => {
    setRunningTriage(true);
    const pollTimer = setInterval(async () => {
      try {
        const items = await api.getPending();
        setPending(items);
      } catch {
        // ignore transient poll errors while triage is running
      }
    }, 3000);

    try {
      const res = await api.runTriage(5);
      showToast(
        "success",
        `Processed ${res.processed} email(s): ${res.paused_for_approval.length} awaiting approval, ${res.skipped.length} skipped.`
      );
      await loadData();
    } catch (err) {
      showToast("error", err.message);
    } finally {
      clearInterval(pollTimer);
      setRunningTriage(false);
    }
  };

  const handleApproveOrEdit = async () => {
    if (!selected) return;
    if (/\[your\s*name\]/i.test(bodyDraft)) {
      setNameWarning("Please replace [Your Name] in the draft before sending.");
      return;
    }

    setNameWarning("");
    setSubmitting(true);
    try {
      const payload = hasEdits
        ? {
            decision: "edit",
            edited_subject: subjectDraft,
            edited_reply_body: bodyDraft,
            ...(selectedSlot ? { edited_slot: selectedSlot } : {}),
          }
        : { decision: "approve" };

      const res = await api.decide(selected.thread_id, payload);
      const calNote = res.execution_result?.calendar_created ? " + calendar event created" : "";
      showToast(
        "success",
        `${hasEdits ? "Edited reply sent" : "Reply approved & sent"}${calNote}.`
      );
      setMobileDetailOpen(false);
      await loadData();
    } catch (err) {
      showToast("error", err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!selected) return;
    setSubmitting(true);
    try {
      await api.decide(selected.thread_id, {
        decision: "reject",
        notes: rejectNotes.trim() || "Rejected from web dashboard",
      });
      showToast("success", `Rejected "${selected.subject}". Nothing was sent.`);
      setMobileDetailOpen(false);
      await loadData();
    } catch (err) {
      showToast("error", err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const tz = health?.timezone || "Asia/Kolkata";
  const displayName = health?.display_name || extractFirstName(health?.email_address);
  const avatarUrl = !avatarFailed ? health?.avatar_url : null;

  // Dedicated centered welcome screen when email is not connected yet
  if (health && !health.connected) {
    return (
      <div key="welcome-view" className="welcome-screen">
        <div className="welcome-card">
          <div className="welcome-logo">
            <CoffeeMailLogo size={54} />
          </div>
          <h1 className="welcome-title">Welcome to Morning Coffee</h1>
          <p className="welcome-subtitle">
            Your calm, human-in-the-loop assistant for triaging unread emails and checking your
            calendar before anything is ever sent.
          </p>
          <p className="welcome-prompt">Connect your email to get started.</p>
          <button
            className="btn btn-primary welcome-btn"
            onClick={handleConnectEmail}
            disabled={connecting}
          >
            {connecting ? (
              <>
                <RefreshCw size={17} className="spin" />
                Waiting for Google sign-in...
              </>
            ) : (
              "Connect Your Email"
            )}
          </button>
        </div>

        {showLogoutConfirm && (
          <div
            className="modal-backdrop"
            onClick={() => setShowLogoutConfirm(false)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="logout-confirm-title"
          >
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <h3 id="logout-confirm-title" className="modal-title">
                Are you sure?
              </h3>
              <p className="modal-text">
                Logging out will disconnect your Google account from Morning Coffee until you sign
                in again.
              </p>
              <div className="modal-actions">
                <button
                  className="btn btn-secondary"
                  onClick={() => setShowLogoutConfirm(false)}
                >
                  Cancel
                </button>
                <button className="btn btn-danger" onClick={handleLogout}>
                  Yes, Log Out
                </button>
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div className={`toast ${toast.type === "error" ? "toast-error" : "toast-success"}`}>
            {toast.type === "error" ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
            <span style={{ flex: 1 }}>{toast.message}</span>
            <button className="toast-close" onClick={() => setToast(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div key="dashboard-view" className="app-shell">
      {/* Top Bar */}
        <header className="topbar">
          <div className="topbar-brand">
            <CoffeeMailLogo size={36} />
            <h1>Morning Coffee</h1>
          </div>

          <div className="topbar-right">
            {health && (
              <span className="topbar-mode">
                <span className={health.dry_run ? "mode-badge-dry" : "mode-badge-live"}>
                  {health.dry_run ? "DRY RUN" : "LIVE GMAIL"}
                </span>
                <span>{tz}</span>
              </span>
            )}
            <button
              className={`run-icon-btn ${runningTriage ? "is-running" : ""}`}
              onClick={handleRunTriage}
              disabled={runningTriage || Boolean(offlineError)}
              title={runningTriage ? "Running triage..." : "Run Triage"}
              aria-label="Run Triage"
            >
              {runningTriage ? <RefreshCw size={17} className="spin" /> : <Play size={17} />}
              <span className="run-btn-label">{runningTriage ? "Running..." : "Run Triage"}</span>
            </button>
          </div>
        </header>

        {offlineError && (
          <div className="offline-strip">
            Backend not reachable at {api.baseUrl}. Start FastAPI with{" "}
            <code>uvicorn app.main:app --reload --port 8001</code>.
          </div>
        )}

        {/* Full-height 3-pane resizable split layout */}
        <div
          className={`split-layout ${resizingPane ? "is-resizing" : ""}`}
          style={{
            gridTemplateColumns: `${railWidth}px 14px ${listWidth}px 14px minmax(320px, 1fr)`,
          }}
        >
          {/* Column 1: User Greeting + Filter Rail */}
          <aside className={`nav-rail ${mobileMenuOpen ? "mobile-menu-open" : ""}`}>
            <div className="user-block">
              <div className="user-avatar">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={displayName}
                    className="user-avatar-img"
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                  />
                ) : (
                  <User size={28} />
                )}
              </div>
              <div className="user-greeting">
                <div className="user-hi">Hi, {displayName}</div>
                {health?.email_address && (
                  <div className="user-email" title={health.email_address}>
                    {health.email_address}
                  </div>
                )}
              </div>
              <button
                className="mobile-menu-btn"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
                aria-expanded={mobileMenuOpen}
              >
                {mobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
              </button>
            </div>

            <div className="nav-collapsible">
              <nav className="nav-filters">
                <button
                  className={`nav-item ${activeFilter === "all" ? "active" : ""}`}
                  onClick={() => {
                    setActiveFilter("all");
                    setMobileMenuOpen(false);
                  }}
                >
                  <span>All</span>
                  <span className="nav-count">{counts.all}</span>
                </button>
                <button
                  className={`nav-item ${activeFilter === "awaiting" ? "active" : ""}`}
                  onClick={() => {
                    setActiveFilter("awaiting");
                    setMobileMenuOpen(false);
                  }}
                >
                  <span>Awaiting Approval</span>
                  <span className="nav-count">{counts.awaiting}</span>
                </button>
                <button
                  className={`nav-item ${activeFilter === "high" ? "active" : ""}`}
                  onClick={() => {
                    setActiveFilter("high");
                    setMobileMenuOpen(false);
                  }}
                >
                  <span>High Urgency</span>
                  <span className="nav-count">{counts.high}</span>
                </button>
                <button
                  className={`nav-item ${activeFilter === "meetings" ? "active" : ""}`}
                  onClick={() => {
                    setActiveFilter("meetings");
                    setMobileMenuOpen(false);
                  }}
                >
                  <span>Meeting Requests</span>
                  <span className="nav-count">{counts.meetings}</span>
                </button>
              </nav>

              <div className="nav-footer">
                <button
                  className="logout-btn"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowLogoutConfirm(true);
                  }}
                >
                  <LogOut size={16} />
                  <span>Log Out</span>
                </button>
              </div>
            </div>
          </aside>

          <div
            className={`pane-resizer ${resizingPane === "rail" ? "active" : ""}`}
            onMouseDown={() => setResizingPane("rail")}
            onDoubleClick={() => setRailWidth(230)}
            title="Drag to resize · Double-click to reset"
            role="separator"
            aria-orientation="vertical"
          />

          {/* Column 2: Email List */}
          <section className="list-pane">
            {filteredItems.length === 0 ? (
              <div className="empty-pane">
                <h3>All caught up</h3>
                <p>No emails in this view. Click the play button at the top right to run triage.</p>
              </div>
            ) : (
              filteredItems.map((item) => {
                const hasConflict = item.calendar_check?.some((s) => !s.available);
                return (
                  <button
                    key={item.thread_id}
                    className={`email-row ${item.thread_id === selectedId ? "active" : ""}`}
                    onClick={() => {
                      setSelectedId(item.thread_id);
                      setMobileMenuOpen(false);
                      setMobileDetailOpen(true);
                    }}
                  >
                    <div className="email-row-top">
                      <span className="email-sender">{item.sender}</span>
                      <span className="urgency-text">{item.triage.urgency}</span>
                    </div>
                    <div className="email-subject">{item.subject}</div>
                    {item.received_at && (
                      <div className="email-time">
                        <Clock size={11} />
                        {formatReceivedAt(item.received_at, tz)}
                      </div>
                    )}
                    <div className="email-tags">
                      <span className="tag">{formatCategory(item.triage.category)}</span>
                      {item.triage.needs_calendar && (
                        <span className={`tag ${hasConflict ? "tag-busy" : "tag-free"}`}>
                          {hasConflict ? "Conflict" : "Free"}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </section>

          <div
            className={`pane-resizer ${resizingPane === "list" ? "active" : ""}`}
            onMouseDown={() => setResizingPane("list")}
            onDoubleClick={() => setListWidth(350)}
            title="Drag to resize · Double-click to reset"
            role="separator"
            aria-orientation="vertical"
          />

          {/* Column 3: Email Detail + Draft & HITL Actions */}
          <main className={`detail-pane ${mobileDetailOpen ? "mobile-open" : ""}`}>
            <button
              className="mobile-back-btn"
              onClick={() => setMobileDetailOpen(false)}
            >
              <ArrowLeft size={18} />
              <span>Back to Emails</span>
            </button>
            {!selected ? (
              <div className="empty-pane">
                <h3>Select an email</h3>
                <p>
                  Every action stays paused at the LangGraph approval gate until you approve, edit,
                  or reject it.
                </p>
              </div>
            ) : (
              <>
                <div className="detail-header">
                  <div>
                    <h2 className="detail-subject">{selected.subject}</h2>
                    <div className="detail-meta">
                      <span>From <strong>{selected.sender}</strong></span>
                      {selected.received_at && (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <Clock size={12} />
                          {formatReceivedAt(selected.received_at, tz)}
                        </span>
                      )}
                      <span className="tag">{formatCategory(selected.triage.category)}</span>
                    </div>
                  </div>
                  <span className="urgency-text">{selected.triage.urgency} URGENCY</span>
                </div>

                {/* Agent Classification & Reasoning */}
                <div className="inset-box">
                  <div className="inset-label">
                    <Sparkles size={16} />
                    Agent Classification &amp; Reasoning
                  </div>
                  <p className="reasoning-summary">{selected.triage.summary}</p>
                  <p className="reasoning-detail">{selected.triage.reasoning}</p>
                </div>

                {/* Calendar Availability (if meeting request) */}
                {selected.calendar_check?.length > 0 && (
                  <div className="inset-box">
                    <div className="inset-label">Google Calendar Availability ({tz})</div>
                    <div className="slots-grid">
                      {selected.calendar_check.map((slot, idx) => {
                        const isSelected =
                          selectedSlot?.start === slot.start && selectedSlot?.end === slot.end;
                        return (
                          <div
                            key={`${slot.start}-${idx}`}
                            className={`slot-row ${slot.available ? "free" : "busy"} ${
                              isSelected ? "selected" : ""
                            }`}
                          >
                            <div>
                              <div className="slot-time">
                                {formatSlot(slot.start, tz)} → {formatSlot(slot.end, tz)}
                              </div>
                              <div className="slot-note">
                                {slot.summary || (slot.available ? "Free" : "Busy")}
                              </div>
                            </div>
                            {slot.available ? (
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ padding: "5px 10px", fontSize: 13 }}
                                onClick={() => setSelectedSlot(slot)}
                              >
                                {isSelected ? (
                                  <>
                                    <Check size={12} /> Selected
                                  </>
                                ) : (
                                  "Use Slot"
                                )}
                              </button>
                            ) : (
                              <span className="tag tag-busy">Busy</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Draft Subject */}
                <div className="field">
                  <label htmlFor="draft-subject">Draft Subject</label>
                  <input
                    id="draft-subject"
                    className="input"
                    value={subjectDraft}
                    onChange={(e) => setSubjectDraft(e.target.value)}
                  />
                </div>

                {/* Draft Reply Body */}
                <div className="field">
                  <label htmlFor="draft-body">
                    Draft Reply Body {hasEdits && <span className="tag" style={{ marginLeft: 6 }}>Edited</span>}
                  </label>
                  <textarea
                    id="draft-body"
                    className="textarea"
                    value={bodyDraft}
                    onChange={(e) => {
                      setBodyDraft(e.target.value);
                      if (nameWarning && !/\[your\s*name\]/i.test(e.target.value)) {
                        setNameWarning("");
                      }
                    }}
                  />
                </div>

                {/* Action Row */}
                <div className="action-row">
                  <div className="reject-group">
                    <input
                      className="input reject-input"
                      placeholder="Optional note..."
                      value={rejectNotes}
                      onChange={(e) => setRejectNotes(e.target.value)}
                    />
                    <button
                      className="btn btn-danger"
                      onClick={handleReject}
                      disabled={submitting}
                    >
                      <XCircle size={15} /> Reject
                    </button>
                  </div>

                  <div className="approve-col">
                    <button
                      className="btn btn-primary"
                      onClick={handleApproveOrEdit}
                      disabled={submitting || !bodyDraft.trim()}
                    >
                      {submitting ? <RefreshCw size={15} className="spin" /> : <Send size={15} />}
                      {hasEdits ? "Save Edit & Send" : "Approve & Send"}
                    </button>
                    {nameWarning && <span className="name-warning">{nameWarning}</span>}
                  </div>
                </div>
              </>
            )}
          </main>
        </div>

        {showLogoutConfirm && (
          <div
            className="modal-backdrop"
            onClick={() => setShowLogoutConfirm(false)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="logout-confirm-title"
          >
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <h3 id="logout-confirm-title" className="modal-title">
                Are you sure?
              </h3>
              <p className="modal-text">
                Logging out will disconnect your Google account from Morning Coffee until you sign
                in again.
              </p>
              <div className="modal-actions">
                <button
                  className="btn btn-secondary"
                  onClick={() => setShowLogoutConfirm(false)}
                >
                  Cancel
                </button>
                <button className="btn btn-danger" onClick={handleLogout}>
                  Yes, Log Out
                </button>
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div className={`toast ${toast.type === "error" ? "toast-error" : "toast-success"}`}>
            {toast.type === "error" ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
            <span style={{ flex: 1 }}>{toast.message}</span>
            <button className="toast-close" onClick={() => setToast(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
    </div>
  );
}
