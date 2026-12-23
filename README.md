# Morning Coffee — Personal Email & Calendar Triage Assistant

A stateful, **human-in-the-loop (HITL)** email and calendar triage assistant built with **FastAPI**, **LangGraph**, **SQLite checkpointing**, **Pydantic v2**, and a **React + Vite** web interface.

Morning Coffee reads unread Gmail threads, classifies intent and urgency into strict Pydantic schemas, checks Google Calendar free/busy availability for meeting requests (default timezone: `Asia/Kolkata`), drafts context-aware replies, and **pauses before executing any outbound action** until you explicitly approve, edit, or reject it.

---

## Architecture

```mermaid
flowchart TD
    A[START] --> B[fetch_emails]
    B --> C[classify_email]
    C -->|needs_reply = false<br/>newsletter / fyi / spam| E[END / Skipped]
    C -->|needs_calendar = true<br/>meeting_request| D[resolve_calendar]
    C -->|urgent_reply| F[draft_reply]
    D --> F
    F --> G(["HITL Approval Gate<br/>interrupt_before=['execute_actions']"])
    G -->|Persisted in SQLite:<br/>data/checkpoints.db| G
    G -->|POST /triage/thread_id/decide<br/>approve / edit / reject| H[execute_actions]
    H --> I[END]
```

## Key Features

- **Human-in-the-Loop Safety Gate:** `interrupt_before=["execute_actions"]` pauses every actionable thread in SQLite before sending any email or creating any calendar event. `execute_actions` requires an explicit human decision before running.
- **Durable Checkpointing:** Every thread is persisted in `data/checkpoints.db` via LangGraph's `SqliteSaver` (WAL mode), so pending approvals survive server restarts.
- **Pluggable LLM Support:** Works with local **Ollama** (e.g., `llama3.1:8b` / `llama3.2:3b`), **OpenAI** (`gpt-4o-mini`), or zero-dependency **heuristic** classification.
- **Security Hygiene:** Wraps all untrusted email fields (`sender`, `received_at`, `subject`, `body`) inside `<untrusted_email>...</untrusted_email>` delimiters with closing-tag escaping, strips CRLF header characters on outbound mail, bounds batch sizes (`1–25`), and clears SQLite checkpoints on logout.
- **Morning Coffee Web UI:**
  - Editorial landing page with one-click Google sign-in and an interactive **Try the Demo** mode.
  - Resizable 3-pane desktop layout with spotlight search, filter rail (`All`, `Awaiting Approval`, `High Urgency`, `Meeting Requests`), Google profile avatar, and inline draft editing with a `[Your Name]` placeholder guard.
  - Built-in **Settings** panel featuring 3 coffee-house themes (**Americano**, **Matcha**, **Latte**), background switcher, content font-size scaling, batch size, default signature, and toast preferences (persisted in `localStorage`).
  - Portrait mobile layout with hamburger drawer and smooth right slide-in review panel.
- **Zero-Credential Dry Run:** `DRY_RUN=true` runs the full backend, frontend, and test suite with realistic mock Gmail threads and Calendar busy blocks.

---

## Project Structure

```text
EmailAssistant/
├── app/
│   ├── config.py            # Environment settings (DRY_RUN, TIMEZONE, LLM, CORS & OAuth config)
│   ├── schemas.py           # Pydantic v2 models (CalendarSlot, EmailTriage, DraftAction, DecisionRequest)
│   ├── prompts.py           # Triage & drafting prompts + untrusted email delimiter wrapper
│   ├── graph.py             # LangGraph state, nodes, conditional routing, SQLite WAL checkpointer
│   ├── main.py              # FastAPI routes (/health, /auth/*, /triage/*)
│   └── tools/
│       ├── gmail_client.py  # Gmail & Google profile OAuth wrapper + DRY_RUN mock inbox/send log
│       └── gcal_client.py   # Google Calendar OAuth wrapper + DRY_RUN free/busy & event log
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── public/
│   │   ├── background.jpg
│   │   └── coffee.jpg
│   └── src/
│       ├── main.jsx         # React entrypoint
│       ├── api.js           # Backend API client with timeouts
│       ├── demoData.js      # Interactive client-side demo dataset
│       ├── App.jsx          # Landing page, 3-pane dashboard, Settings & mobile layout
│       └── style.css        # Themes (Americano, Matcha, Latte), animations & responsive styles
├── tests/
│   ├── test_schemas.py      # Schema validation & prompt delimiter escaping tests
│   └── test_workflow.py     # Routing, pause/resume, security guards, and API endpoint tests
├── .env.example
├── requirements.txt
└── README.md
```

---

## Quickstart (Dry Run)

### 1. Backend
```powershell
python -m venv .venv
.venv\Scripts\activate          # Windows (macOS/Linux: source .venv/bin/activate)

pip install -r requirements.txt
copy .env.example .env          # Windows (macOS/Linux: cp .env.example .env)
```

Start the FastAPI server:
```powershell
uvicorn app.main:app --reload --port 8001
```
Interactive OpenAPI docs are available at `http://127.0.0.1:8001/docs`.

### 2. Frontend (Morning Coffee UI)
In a second terminal:
```powershell
cd frontend
npm install
npm run dev
```
Open **`http://localhost:5173`** in your browser and click **Run Triage**.

---

## Connecting Live Gmail, Calendar & Local Ollama

1. In [Google Cloud Console](https://console.cloud.google.com/), enable the **Gmail API** and **Google Calendar API**.
2. Configure the **OAuth consent screen** (add your Gmail address under **Test users**).
3. Create an **OAuth 2.0 Client ID (Desktop app)** and save the JSON as `credentials.json` in the project root (git-ignored).
4. Update `.env`:
   ```env
   DRY_RUN=false
   TIMEZONE=Asia/Kolkata

   # Local Ollama (free) — or set LLM_PROVIDER=openai with OPENAI_API_KEY
   LLM_PROVIDER=ollama
   OLLAMA_MODEL=llama3.1:8b
   OLLAMA_BASE_URL=http://127.0.0.1:11434
   ```
5. Start Ollama (`ollama serve`), restart `uvicorn`, and click **Connect Your Email** on the landing page (`token.json` is saved locally and git-ignored).

---

## API Endpoints

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Server status, mode (`dry_run`), timezone, and connected Google profile |
| `POST` | `/auth/connect` | Launch Google OAuth sign-in and cache user profile |
| `POST` | `/auth/logout` | Remove local `token.json` and clear stored SQLite checkpoints |
| `POST` | `/triage/run?max_results=10` | Fetch unread threads (`1–25`) and pause actionable ones at the HITL gate |
| `GET` | `/triage/pending` | List all threads currently awaiting approval |
| `POST` | `/triage/{thread_id}/decide` | Submit `approve`, `edit`, or `reject` to resume a paused thread |

---

## Running Tests

```powershell
pytest -v
```
Tests run automatically in isolated `DRY_RUN` mode with a temporary SQLite database, verifying schema validation, delimiter escaping, CRLF header stripping, conditional routing, HITL pause/resume, logout state isolation, and FastAPI status codes.
