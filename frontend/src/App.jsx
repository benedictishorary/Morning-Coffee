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
  Search,
  Send,
  Settings,
  Sparkles,
  User,
  X,
  XCircle,
} from "lucide-react";
import { api } from "./api.js";
import { DEMO_HEALTH, DEMO_PENDING_ITEMS } from "./demoData.js";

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

const THEME_OPTIONS = [
  { id: "americano", name: "Americano", swatches: ["#1e120c", "#3a251a", "#d49b35"] },
  { id: "matcha", name: "Matcha", swatches: ["#16241a", "#26402d", "#9db882"] },
  { id: "latte", name: "Latte", swatches: ["#e6dac7", "#f7f1e6", "#a86434"] },
];

const BG_OPTIONS = [
  { id: "forest", label: "Forest" },
  { id: "coffee", label: "Coffee" },
  { id: "solid", label: "Minimal" },
];

const FONT_SIZE_OPTIONS = [
  { id: "sm", label: "Small" },
  { id: "md", label: "Medium" },
  { id: "lg", label: "Large" },
];

function readPref(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [health, setHealth] = useState(null);
  const [offlineError, setOfflineError] = useState("");
  const [pending, setPending] = useState([]);
  const [activeFilter, setActiveFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  const [subjectDraft, setSubjectDraft] = useState("");
  const [bodyDraft, setBodyDraft] = useState("");
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [rejectNotes, setRejectNotes] = useState("");
  const [nameWarning, setNameWarning] = useState("");

  const [runningTriage, setRunningTriage] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState(null);

  // User preferences persisted in localStorage
  const [theme, setTheme] = useState(() => readPref("mc_theme", "americano"));
  const [bgStyle, setBgStyle] = useState(() => readPref("mc_bg", "forest"));
  const [fontSize, setFontSize] = useState(() => readPref("mc_font", "md"));
  const [triageBatch, setTriageBatch] = useState(() => Number(readPref("mc_batch", "5")) || 5);
  const [toastsEnabled, setToastsEnabled] = useState(() => readPref("mc_toasts", "true") !== "false");
  const [signatureName, setSignatureName] = useState(() => readPref("mc_signature", ""));

  const [railWidth, setRailWidth] = useState(255);
  const [listWidth, setListWidth] = useState(360);
  const [resizingPane, setResizingPane] = useState(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const showToast = useCallback(
    (type, message) => {
      if (type !== "error" && !toastsEnabled) return;
      setToast({ type, message });
    },
    [toastsEnabled]
  );

  useEffect(() => {
    try {
      localStorage.setItem("mc_theme", theme);
      localStorage.setItem("mc_bg", bgStyle);
      localStorage.setItem("mc_font", fontSize);
      localStorage.setItem("mc_batch", String(triageBatch));
      localStorage.setItem("mc_toasts", String(toastsEnabled));
      localStorage.setItem("mc_signature", signatureName);
    } catch {
      // ignore storage errors
    }
  }, [theme, bgStyle, fontSize, triageBatch, toastsEnabled, signatureName]);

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
        const maxRail = Math.min(480, Math.max(200, window.innerWidth - listWidth - 260));
        setRailWidth(Math.min(Math.max(e.clientX - 8, 150), maxRail));
      } else if (resizingPane === "list") {
        const nextList = e.clientX - railWidth - 9;
        const maxList = Math.max(260, window.innerWidth - railWidth - 260);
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
        return null;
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
    let items = pending;
    if (activeFilter === "high") {
      items = items.filter((i) => i.triage.urgency === "high");
    } else if (activeFilter === "meetings") {
      items = items.filter((i) => i.triage.needs_calendar);
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => {
      const haystack = `${i.sender} ${i.subject} ${i.triage?.summary || ""} ${i.triage?.category || ""}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [pending, activeFilter, searchQuery]);

  // Clear selection if the selected item is no longer in the active filter
  useEffect(() => {
    if (selectedId && !filteredItems.some((item) => item.thread_id === selectedId)) {
      setSelectedId(null);
      setMobileDetailOpen(false);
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
    const trimmedSig = signatureName.trim();
    const initialBody = trimmedSig
      ? selected.draft.email_body.replace(/\[your\s*name\]/gi, trimmedSig)
      : selected.draft.email_body;
    setBodyDraft(initialBody);
    setSelectedSlot(selected.draft.calendar_slot || null);
    setRejectNotes("");
    setNameWarning("");
  }, [selected, signatureName]);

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
    if (!showLogoutConfirm && !showSettings) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setShowLogoutConfirm(false);
        setShowSettings(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showLogoutConfirm, showSettings]);

  const handleTryDemo = () => {
    setDemoMode(true);
    setOfflineError("");
    setHealth(DEMO_HEALTH);
    setPending(DEMO_PENDING_ITEMS);
    setSelectedId(null);
    setActiveFilter("all");
    setSearchQuery("");
    showToast("success", "Demo mode active — try reviewing, editing, approving, or rejecting!");
  };

  const handleLogout = async () => {
    setShowLogoutConfirm(false);
    if (demoMode) {
      setDemoMode(false);
      setPending([]);
      setSelectedId(null);
      setMobileDetailOpen(false);
      await loadData();
      return;
    }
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
    if (demoMode) {
      setPending(DEMO_PENDING_ITEMS);
      showToast("success", "Demo triage complete: 3 awaiting approval, 1 newsletter skipped.");
      return;
    }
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
      const res = await api.runTriage(triageBatch);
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
    if (demoMode) {
      const calNote = selected.draft.create_calendar_event ? " + calendar event created (demo)" : " (demo)";
      setPending((prev) => prev.filter((item) => item.thread_id !== selected.thread_id));
      setSelectedId(null);
      setMobileDetailOpen(false);
      showToast(
        "success",
        `${hasEdits ? "Edited reply sent" : "Reply approved & sent"}${calNote}.`
      );
      return;
    }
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
    if (demoMode) {
      setPending((prev) => prev.filter((item) => item.thread_id !== selected.thread_id));
      setSelectedId(null);
      setMobileDetailOpen(false);
      showToast("success", `Rejected "${selected.subject}". Nothing was sent.`);
      return;
    }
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

  // Editorial scrollable landing page when email is not connected yet
  if (health && !health.connected) {
    return (
      <div key="welcome-view" className="landing-page" id="landing-top">
        {/* Section 1: Full-viewport Coffee Hero */}
        <section className="landing-hero">
          <nav className="landing-nav" aria-label="Landing navigation">
            <a href="#landing-connect" className="landing-nav-link">
              About Us
            </a>
            <a href="#landing-contact" className="landing-nav-link">
              Contact
            </a>
            <button
              type="button"
              className="landing-nav-link"
              onClick={handleConnectEmail}
              disabled={connecting}
            >
              {connecting ? "Signing In..." : "Sign In"}
            </button>
          </nav>

          <div className="landing-hero-center">
            <h1 className="landing-title">Morning coffee</h1>
            <p className="landing-subtext">
              CALM, HUMAN-IN-THE-LOOP EMAIL &amp; CALENDAR TRIAGE.
              <br />
              NOTHING IS EVER SENT WITHOUT YOUR APPROVAL.
            </p>
          </div>

          <a href="#landing-connect" className="landing-scroll-hint" aria-label="Scroll to connect">
            ↓
          </a>
        </section>

        {/* Section 2: Very dark brown textured editorial band */}
        <section className="landing-band" id="landing-connect">
          <div className="landing-band-inner">
            <div className="landing-eyebrow">PERSONAL INBOX · ASIA / KOLKATA</div>
            <div className="landing-mark">
              <CoffeeMailLogo size={48} />
            </div>
            <h2 className="landing-editorial-heading">Begin your morning calmly</h2>
            <p className="landing-editorial-copy">
              Connect your Gmail &amp; Google Calendar to triage unread threads, spot schedule
              conflicts, and review every drafted reply before anything leaves your inbox.
            </p>

            <div className="landing-cta-wrap">
              <button
                className="landing-connect-btn"
                onClick={handleConnectEmail}
                disabled={connecting}
              >
                {connecting ? (
                  <>
                    <RefreshCw size={16} className="spin" />
                    WAITING FOR GOOGLE SIGN-IN...
                  </>
                ) : (
                  "CONNECT YOUR EMAIL"
                )}
              </button>

              <div className="landing-demo-row">
                <button
                  type="button"
                  className="welcome-demo-link"
                  onClick={handleTryDemo}
                  disabled={connecting}
                >
                  or try the demo
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Atmospheric closing strip */}
        <footer className="landing-footer" id="landing-contact">
          <div className="landing-footer-inner">
            <div className="landing-footer-mark">
              <CoffeeMailLogo size={36} />
            </div>
            <p className="landing-footer-quote">
              Every reply paused at the approval gate. Every morning unhurried.
            </p>
            <div className="landing-footer-brand">Morning Coffee</div>
            <div className="landing-social-links">
              <a
                href="https://github.com/benedictishorary"
                target="_blank"
                rel="noreferrer"
                className="landing-social-link"
              >
                GitHub
              </a>
              <span className="landing-social-dot" aria-hidden="true">·</span>
              <a
                href="https://www.linkedin.com/in/benedict-ishorary"
                target="_blank"
                rel="noreferrer"
                className="landing-social-link"
              >
                LinkedIn
              </a>
              <span className="landing-social-dot" aria-hidden="true">·</span>
              <span className="landing-social-email">benedictishorary2@gmail.com</span>
            </div>
            <a href="#landing-top" className="landing-back-top">
              ^ BACK TO TOP
            </a>
          </div>
        </footer>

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
    <div
      key="dashboard-view"
      className="app-shell"
      data-theme={theme}
      data-bg={bgStyle}
      data-font={fontSize}
    >
      {/* Top Bar */}
        <header className="topbar">
          <div className="topbar-brand">
            <CoffeeMailLogo size={36} />
            <h1>Morning coffee</h1>
          </div>

          <div
            className="topbar-search-wrap"
            style={{ left: `${Math.max(railWidth + 9, 195)}px`, width: `${listWidth}px` }}
          >
            <Search size={16} className="list-search-icon" />
            <input
              type="text"
              className="list-search-input"
              placeholder="Search emails..."
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.currentTarget.blur();
                  setSearchFocused(false);
                }
              }}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search emails"
            />
            {searchQuery && (
              <button
                type="button"
                className="list-search-clear"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="topbar-right">
            <button
              className={`run-icon-btn ${runningTriage ? "is-running" : ""}`}
              onClick={handleRunTriage}
              disabled={runningTriage || Boolean(offlineError)}
              title={runningTriage ? "Running triage..." : "Run Triage"}
              aria-label="Run Triage"
            >
              {runningTriage ? <RefreshCw size={16} className="spin" /> : <Play size={16} />}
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
            gridTemplateColumns: `${railWidth}px 1px ${listWidth}px 1px minmax(320px, 1fr)`,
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
                    setShowSettings(true);
                  }}
                >
                  <Settings size={16} />
                  <span>Settings</span>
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
                      if (item.thread_id === selectedId && window.innerWidth > 768) {
                        setSelectedId(null);
                      } else {
                        setSelectedId(item.thread_id);
                        setMobileMenuOpen(false);
                        setMobileDetailOpen(true);
                      }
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

          {/* Column 3: Email Detail + Draft & HITL Actions — only appears when an email is selected */}
          {selected && (
            <main className={`detail-pane ${mobileDetailOpen ? "mobile-open" : ""}`}>
              <button
                className="mobile-back-btn"
                onClick={() => {
                  setMobileDetailOpen(false);
                  setSelectedId(null);
                }}
              >
                <ArrowLeft size={18} />
                <span>Back to Emails</span>
              </button>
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
            </main>
          )}
        </div>

        {searchFocused && (
          <div
            className="search-dim-overlay"
            onClick={() => setSearchFocused(false)}
            aria-hidden="true"
          />
        )}

        {showSettings && (
          <div
            className="modal-backdrop"
            onClick={() => setShowSettings(false)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-modal-title"
          >
            <div className="settings-modal" onClick={(e) => e.stopPropagation()}>
              <div className="settings-header">
                <h3 id="settings-modal-title" className="settings-title">
                  Settings
                </h3>
                <button
                  type="button"
                  className="settings-close-btn"
                  onClick={() => setShowSettings(false)}
                  aria-label="Close settings"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="settings-body">
                {/* Theme Palette */}
                <div className="settings-group">
                  <div className="settings-label">Theme Palette</div>
                  <div className="theme-grid">
                    {THEME_OPTIONS.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={`theme-option ${theme === t.id ? "active" : ""}`}
                        onClick={() => setTheme(t.id)}
                      >
                        <span className="theme-swatches">
                          {t.swatches.map((hex) => (
                            <span
                              key={hex}
                              className="swatch-dot"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </span>
                        <span>{t.name}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Background */}
                <div className="settings-group">
                  <div className="settings-label">Background</div>
                  <div className="segmented-row">
                    {BG_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`seg-btn ${bgStyle === opt.id ? "active" : ""}`}
                        onClick={() => setBgStyle(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Content Font Size */}
                <div className="settings-group">
                  <div className="settings-label">Content Font Size</div>
                  <div className="segmented-row">
                    {FONT_SIZE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`seg-btn ${fontSize === opt.id ? "active" : ""}`}
                        onClick={() => setFontSize(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Emails per Triage Run */}
                <div className="settings-group">
                  <div className="settings-label">Emails per Triage Run</div>
                  <div className="segmented-row">
                    {[3, 5, 10].map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`seg-btn ${triageBatch === n ? "active" : ""}`}
                        onClick={() => setTriageBatch(n)}
                      >
                        Latest {n}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Default Signature */}
                <div className="settings-group">
                  <label htmlFor="settings-signature" className="settings-label">
                    Default Draft Signature
                  </label>
                  <input
                    id="settings-signature"
                    className="input settings-input"
                    placeholder="Auto-replaces [Your Name] in drafts (optional)"
                    value={signatureName}
                    onChange={(e) => setSignatureName(e.target.value)}
                  />
                </div>

                {/* Notifications Toggle */}
                <div className="settings-row-toggle">
                  <div>
                    <div className="settings-label" style={{ marginBottom: 2 }}>
                      Status Notifications
                    </div>
                    <div className="settings-hint">Show toast confirmations after triage &amp; actions</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={toastsEnabled}
                    className={`toggle-switch ${toastsEnabled ? "on" : ""}`}
                    onClick={() => setToastsEnabled((v) => !v)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </div>

                {/* Account Info */}
                <div className="settings-account-info">
                  <span>{health?.email_address || "Not signed in"}</span>
                  <span>{tz}</span>
                </div>
              </div>

              <div className="settings-footer">
                <button
                  type="button"
                  className="btn btn-danger settings-logout-btn"
                  onClick={() => {
                    setShowSettings(false);
                    setShowLogoutConfirm(true);
                  }}
                >
                  <LogOut size={15} />
                  <span>Log Out</span>
                </button>
              </div>
            </div>
          </div>
        )}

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
