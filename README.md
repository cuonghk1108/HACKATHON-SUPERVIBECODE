<p align="center">
  <img src="frontend/public/brand/cashflow-guard-logo.png" width="160" alt="CashFlow Guard AI logo">
</p>

# CashFlow Guard AI

**Know what you can afford to restock before cash runs short.**

CashFlow Guard AI is a cash-flow and operations workspace for small wholesalers that sell on credit. It connects order entry, stock movements, invoice records, payment promises, and QR reconciliation. A shop owner can see how a delayed payment changes the cash available for a restock decision.

**Team 6 Super Vibecode · GDG-HUST Internal Hackathon 2026 · SME2**

[Product](#introduction) · [Quick start](#quick-start) · [API](#api-reference) · [Security](#security) · [Team](#development-team)

## Contents

- [Introduction](#introduction)
- [Problem and solution](#problem-and-solution)
- [Project goals](#project-goals)
- [Features](#features)
- [AI and financial intelligence](#ai-and-financial-intelligence)
- [System architecture](#system-architecture)
- [Technology stack](#technology-stack)
- [Repository structure](#repository-structure)
- [User interface](#user-interface)
- [Database architecture](#database-architecture)
- [API reference](#api-reference)
- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [VietQR integration](#vietqr-integration)
- [Security](#security)
- [Testing](#testing)
- [Deployment](#deployment)
- [Development team](#development-team)
- [Roadmap](#roadmap)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [License](#license)
- [Contact](#contact)

## Introduction

The first use case is a supplier that sells coffee ingredients to cafés. Staff may receive orders through Excel, check stock while preparing shipments, and track instalments in chat. The owner needs the timing of those payments to decide when to replenish stock and how much cash to reserve. CashFlow Guard AI brings the records needed for that decision into one workspace, with human approval for extracted promises and incoming documents.

## Problem and solution

A sheet can show that stock is low, and a chat can show that a customer intends to pay. Neither entry changes actual cash until the customer pays and the transaction is reconciled. The product models those states explicitly, so the team can distinguish an approved expected receipt from a posted payment.

The hackathon fixture starts with a VND 30 million balance. A customer promises VND 20 million before a VND 60 million supplier payment falls due. The projected shortfall is VND 10 million if the customer pays on time and VND 30 million if they pay three days late. A restock of 12 cases would cost another VND 14.4 million. The workspace shows stock pressure and cash exposure together. These figures describe a synthetic scenario.

## Project goals

1. Enter and validate an order once, then use it to drive fulfilment, stock and the invoice record.
2. Give staff enough context to review a payment promise before it enters the forecast.
3. Compare a seven-day baseline with a delayed-collection scenario and explain where cash runs short.
4. Keep an auditable distinction between a scheduled receipt, a payment under review and a posted transaction.
5. Make the core demo reproducible with fixtures and local AI logic.

## Features

| Area | Available in the code | Setup or verification |
| --- | --- | --- |
| Order and inventory operations | Excel preview and commit, barcode-assisted fulfilment, stock movements and sample invoice PDF | Use the supplied demo data. The sample PDF is for operations review. |
| Payables and ledger | Review an inbound document, approve a payable, list balances, bills and payment promises, export an operations workbook | Check the invoice fields and due date before approval. |
| Cash-flow workspace | Seven-day balance forecast, delayed-receipt scenarios, reorder metrics and stock/cash advisory | Results depend on current stock, dated obligations and confirmed promises. |
| AI-assisted intake | Personal-data filtering, promise extraction and PDF text extraction | Local logic is available. Vision and model calls require provider configuration. |
| Account management | Email/password, sessions, profile and bank-account settings, security events and Google OAuth | Google requires credentials and a registered callback. Password reset delivery depends on the deployment configuration and should be verified separately. |
| Super Admin | Separate login, TOTP setup, user and organization controls, subscription administration, audit and system views | Bootstrap an authorized administrator privately. Verify live controls with the intended roles in staging. |
| QR and Zalo OA | QR generation, partner callback handling and Zalo OpenAPI integration | Requires approved provider access and deployment-specific configuration. Demo events are separate. |

## AI and financial intelligence

| Module | Input and output | Operational rule |
| --- | --- | --- |
| AI01 | Message text to sanitized text and redaction tokens | Apply the filter before a provider call. Review the sanitized preview before sharing sensitive content. |
| AI02 | Message, timestamp, selected invoice and remaining balance to payment drafts | Preserve amounts and explicit dates where supported. Keep ambiguous dates under review. A conditional promise can have an explicit date and still require approval. |
| AI02 document intake | Uploaded invoice to a draft with amount and due date | Read text-layer PDFs locally. Image or scan processing can use a configured provider. Approval creates the payable. |
| AI03 | Actual balance, dated commitments and stock history to forecast and advisory | Only eligible receipts and open outflows enter the forecast. Show assumptions and funding gaps before suggesting a restock. |
| AI04 | Twenty synthetic messages with expected outcomes | The [recorded run](docs/ai_eval_report.md) is a local evaluation on the reference set. See [Testing](#testing) for the current runner limitation. |

The gateway supports local processing and configured OpenAI or Gemini providers. Use `AI02_MODE=local` for repeatable demos. A provider response remains a draft. The user checks the invoice, amount, date and eligibility before approving it. The repository contains an AI05 screenshot fixture and helper scripts. The active frontend manifest lacks the OCR dependencies those helpers require, so screenshot OCR is excluded from the default setup below.

## System architecture

```mermaid
flowchart TD
    Web["Next.js workspace and admin UI"] -->|"Same-origin /api requests"| API["FastAPI routes and services"]
    API --> DB[("SQLite ledger, account and admin data")]
    API -->|"Configured model calls"| AI["Gemini or OpenAI"]
    API -->|"OAuth and messaging"| Zalo["Zalo Official Account"]
    QR["VietQR partner"] -->|"Authenticated transaction callback"| API
    Google["Google OAuth"] -->|"Configured sign-in callback"| API
```

Next.js rewrites API and VietQR callback paths to FastAPI. The backend handles validation, state changes, forecasts and provider calls. It stores development and deployment data in configured SQLite files. Read the [Next.js rewrites](frontend/next.config.mjs), [FastAPI entry point](backend/app/main.py) and [database module](backend/app/database.py) for implementation details.

## Technology stack

| Layer | Technology from the checked-in configuration |
| --- | --- |
| Web | Next.js 16.5, React 19, TypeScript, Tailwind CSS 4 |
| Formatting and workflows | Recharts, ZXing, Lucide React |
| Backend | Python, FastAPI, Pydantic, Uvicorn and HTTPX |
| Storage | SQLite |
| Document intake | pypdf, pypdfium2 and Pillow |
| Test tooling | pytest, FastAPI TestClient and Node's built-in test runner |
| Packaging | Docker and Docker Compose. The VPS profile includes Caddy. |

The Node version files and frontend Docker image select Node 25. The backend Docker image uses Python 3.12. Dependency versions for reproducible frontend installs are in the [frontend lockfile](frontend/package-lock.json).

## Repository structure

```text
backend/
  app/
    routers/          Ledger, workspace, AI, authentication and provider endpoints
    services/         Extraction, forecasting, auth, storage and provider adapters
  scripts/            Super Admin bootstrap
frontend/
  src/app/            Next.js pages
  src/components/     Workspace, account and admin components
  src/lib/            API clients
  public/brand/       Product identity
docs/                 AI evaluation, examples and deployment notes
fixtures/             Synthetic AI cases, sample PDF and historical OCR fixture
scripts/              Hosting entry points, initialization helpers and evaluations
deploy/               VPS, reverse proxy and environment examples
tests/                Backend regression tests
```

## User interface

| Route | Purpose |
| --- | --- |
| `/` and `/dashboard` | Operations workspace and cash-flow dashboard |
| `/login`, `/register` and `/forgot-password` | User access and recovery |
| `/profile` and `/security` | Profile, bank settings, sessions and security events |
| `/superadmin/login` and `/superadmin/dashboard` | Separate Super Admin access and dashboard |
| `/superadmin/organizations`, `/superadmin/payments` and `/superadmin/audit-logs` | Administration and oversight views |

The repository includes brand assets and fixtures. A verified screenshot set is still pending. Capture the main workspace, delayed-payment forecast, QR review and Super Admin dashboard with synthetic data before publishing product screenshots.

## Database architecture

| Domain | Representative tables | Responsibility |
| --- | --- | --- |
| Ledger | `accounts`, `bills`, `promises` | Balance, receivables/payables and scheduled receipts |
| Operations | `import_batches`, `orders`, `order_items`, `stock_movements`, `approved_inbound_docs` | Import tracking, order fulfilment, inventory and source documents |
| Payments | `payment_requests`, `payment_events` | Reference matching, recorded events and reconciliation |
| Identity | `users`, `auth_providers`, `auth_sessions`, `security_events` | User identity, sessions and security activity |
| Administration | `organizations`, `organization_members`, `admin_sessions`, `organization_subscriptions`, `audit_logs` | Organization membership, admin sessions, plans and actions |

Table definitions are initialized in the [database module](backend/app/database.py), [inventory schema](backend/app/inventory.sql) and the relevant [services](backend/app/services/). Demo initialization applies when a new ledger is created. Keep test and real data in separate database paths. Organization tables are present. Tenant isolation across ledger and operations endpoints still needs end-to-end verification.

## API reference

Open the FastAPI schema at [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs) after startup. The schema is the source of truth for payloads and status codes.

| Method and path | Purpose |
| --- | --- |
| `GET /api/healthz` | Service health |
| `POST /api/orders/import/preview` and `POST /api/orders/import/commit` | Validate and commit an Excel import |
| `POST /api/inventory/fulfill` and `GET /api/invoices/{invoice_id}/pdf` | Confirm fulfilment and retrieve sample invoice |
| `POST /api/inbound-docs/extract` and `POST /api/inbound-docs/approve` | Extract a document draft and approve it |
| `POST /api/promises/sanitize` and `POST /api/promises/extract` | Preview masking and extract payment drafts |
| `GET /api/cashflow`, `GET /api/forecast/inventory` and `POST /api/cashflow/scenarios` | View forecasts and simulate a delay |
| `GET /api/ledger/summary` and `GET /api/reports/operations.xlsx` | Inspect ledger totals and download a report |
| `POST /api/payment-requests` and `POST /api/vietqr/generate` | Create a payment request and generate QR information |
| `POST /api/token_generate` and `POST /bank/api/transaction-sync` | Official VietQR callback contract |
| `GET /api/auth/me` and `GET /api/superadmin/dashboard` | Current session and authorized admin dashboard |
| `POST /api/zalo/webhook` | Receive signed Zalo OA events |

## Quick start

Install Git, Node.js 25 with npm, and Python 3.12. The frontend lockfile lives in `frontend/`. Install the frontend from there and run backend commands from the repository root. No separate worker is needed for this setup.

```powershell
git clone https://github.com/cuonghk1108/HACKATHON-SUPERVIBECODE.git
cd HACKATHON-SUPERVIBECODE
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
npm --prefix frontend ci
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
if (!(Test-Path frontend/.env.local)) { Copy-Item frontend/.env.example frontend/.env.local }
```

On macOS or Linux, use `python3 -m venv .venv` and `./.venv/bin/python` in place of the Windows venv executable. Copy the examples only if the target files are absent.

For a demo with isolated data, set `CASHFLOW_DB_PATH=backend/data/cashflow-demo.sqlite3`, `CASHFLOW_INIT=demo` and `AI02_MODE=local` in `backend/.env`. Use `APP_ENV=development` and `COOKIE_SECURE=false` on local HTTP. Demo setup is optional. Leave reset and simulated-payment routes disabled outside a disposable demo ledger.

For live backend calls from the local frontend, set `NEXT_PUBLIC_USE_MOCKS=false`, `NEXT_PUBLIC_USE_AI02=true` and leave `NEXT_PUBLIC_API_BASE` empty to use the Next.js proxy. Set `BACKEND_INTERNAL_URL=http://127.0.0.1:8000` in `frontend/.env.local`.

Start the backend and frontend in separate terminals from the repository root.

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

```powershell
npm --prefix frontend run dev
```

Open [the workspace](http://localhost:3000), [dashboard](http://localhost:3000/dashboard) or [API health](http://127.0.0.1:8000/api/healthz). To build the frontend with its project manifest, run `npm --prefix frontend run build` and use `npm --prefix frontend run start` with the configured backend available.

## Environment variables

Copy the tracked examples for [backend](backend/.env.example), [frontend](frontend/.env.example) and [VPS](deploy/vps/env.example). Keep provider keys and bootstrap credentials in server-side environment settings. In particular, every `NEXT_PUBLIC_*` variable is public to the client.

| Variables | Use |
| --- | --- |
| `CASHFLOW_DB_PATH`, `CASHFLOW_INIT` | Select the ledger file and initialize an empty or demo ledger on first use. |
| `APP_ENV`, `COOKIE_SECURE`, `APP_URL`, `FRONTEND_URL`, `BACKEND_URL`, `CORS_ORIGINS` | Choose environment, cookie behavior, public URLs and allowed origins. |
| `SESSION_SECRET`, `JWT_SECRET` | Server-side signing configuration. Set unique secrets in shared environments. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Optional Google OAuth credentials and exact callback URL. |
| `AI02_MODE`, `AI_PROVIDER`, `GEMINI_MODEL`, `GEMINI_API_KEY`, `OPENAI_MODEL`, `OPENAI_API_KEY` | Select local or provider mode and configure the selected provider. |
| `VIETQR_API_BASE`, `VIETQR_USERNAME`, `VIETQR_PASSWORD` | Optional outbound VietQR configuration. |
| `VIETQR_CALLBACK_USERNAME`, `VIETQR_CALLBACK_PASSWORD`, `VIETQR_CALLBACK_TOKEN_TTL`, `VIETQR_CALLBACK_SIGN_SECRET` | Credentials and verification settings for partner callbacks. |
| `ZALO_APP_ID`, `ZALO_APP_SECRET`, `ZALO_OA_SECRET_KEY`, `ZALO_REDIRECT_URI`, `ZALO_OA_ACCESS_TOKEN`, `ZALO_OA_REFRESH_TOKEN` | Optional OAuth, OA messaging and webhook configuration. |
| `SUPERADMIN_BOOTSTRAP_EMAIL`, `SUPERADMIN_BOOTSTRAP_PASSWORD`, `SUPERADMIN_BOOTSTRAP_NAME` | Private staging or deployment bootstrap configuration. |
| `CASHFLOW_ENABLE_DEMO_MUTATIONS` | Developer-only reset and simulated payment controls. Defaults to off. |
| `NEXT_PUBLIC_USE_MOCKS`, `NEXT_PUBLIC_USE_AI02`, `NEXT_PUBLIC_API_BASE`, `BACKEND_INTERNAL_URL` | Route frontend data and AI calls. Use an empty public API base for the internal rewrite. |
| `NEXT_PUBLIC_AS_OF`, `NEXT_PUBLIC_SITE_URL` | Optional demo forecast date and frontend site metadata. |

Restart the backend after environment changes. Rebuild production frontend assets after changing public configuration or its rewrite target.

## VietQR integration

1. Create a payment request and record the reference alongside the receivable.
2. Generate the QR information for the payment. A generated QR leaves the balance unchanged.
3. The partner obtains a callback token using `POST /api/token_generate`. The transaction is delivered separately to `POST /bank/api/transaction-sync`. Configure credentials, signature handling and registered URLs with the provider in the intended environment.
4. The backend validates the callback and looks up the reference. A matching credit can be recorded against the request. A repeated transaction is handled as a duplicate. A mismatched amount goes to review and leaves the balance unchanged.
5. Check the status in the ledger and review unmatched or closed requests before any manual correction.

| Environment | What to use |
| --- | --- |
| Local demo | Synthetic fixtures or browser mocks. The development route `POST /api/payments/webhook` requires the local demo switch and should use an isolated ledger. |
| Staging or partner sandbox | Provider-issued test access if available, HTTPS callbacks and a separate ledger. Verify matching, replay handling and incorrect amounts before moving on. |
| Production | Approved partner access, protected callback routes and a monitored reconciliation process. Follow the security and release gates below. |

For Zalo, link the app to an Official Account, configure the OAuth callback and register the signed webhook for text events. Use `GET /api/zalo/status` to inspect configuration without exposing keys. A real OA connection and outbound messaging require provider authorization. The code distinguishes this integration from chat text pasted into the workspace.

## Security

- Email/password authentication uses salted scrypt hashes. The enterprise auth routes implement session controls, CSRF checks and role checks for protected actions.
- Super Admin has a distinct session flow and TOTP capability. Use configuration and staging tests to establish which administrators can perform each operation.
- Pydantic validates API input. Ledger code uses parameterized queries for key operations. VietQR handles duplicate and mismatched callbacks. Zalo requires webhook verification and limits request size.
- Sensitive processing crosses a trust boundary in provider mode. Review sanitized text and confirm whether a document contains information that may be sent externally.
- Set secure cookies and concrete CORS origins for HTTPS. Use protected backend secrets and keep demo mutations disabled on shared systems.

Release gates still include organization-level authorization for every sensitive object, verification of OA operation permissions, callback replay tests, dependency advisory checks, and backup/restore rehearsal. The documented synthetic checks support the hackathon workflow. Production financial data requires a separate assessment.

## Testing

Install backend test dependencies into the same venv, then run regression tests in an isolated test configuration. Keep live keys and provider traffic out of the test environment.

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-test.txt
.\.venv\Scripts\python.exe -m pytest -q tests/test_ai01.py tests/test_preview_api.py
node --test frontend/src/mocks/db.test.ts
```

| Area | Evidence or entry point |
| --- | --- |
| Local AI01 and AI02 | [Test fixtures](fixtures/messages_20.json), [routing test](tests/test_preview_api.py) and [batch checker](scripts/check_ai02.py). The checker emits a local CSV. |
| Forecast and ledger | [Forecast tests](tests/test_forecast.py), [forecast integration](tests/test_ai03_integration.py) and [ledger tests](tests/test_ledger_api.py). |
| Authentication and admin | [Enterprise authentication](tests/test_enterprise_auth_security.py), [Super Admin](tests/test_superadmin_control_center.py) and [defensive controls](tests/test_security_controls.py). |
| Provider callbacks | [VietQR callback tests](tests/test_vietqr_callback.py) and [Zalo OpenAPI tests](tests/test_zalo_openapi.py). |
| AI04 | [Recorded local evaluation](docs/ai_eval_report.md) and [case-level data](docs/ai_eval_report.json). The runner currently imports `usage_log`, which the current gateway no longer exposes. Restore that interface before using the runner on this version. |

The saved AI04 evaluation matched amounts for 20/20 synthetic messages and explicit dates for 17/17 instalments, with a mean latency of 7.73 ms through a local TestClient. These figures describe that recorded run. Coverage, live provider reliability and production performance have not been established here.

## Deployment

| Environment | Deployment profile |
| --- | --- |
| Development | Separate FastAPI and Next.js terminals, or `docker compose up -d --build` for the SQLite-backed local Compose profile. |
| Staging | Use an isolated volume, sandbox credentials and a private HTTPS endpoint. Validate exact OAuth and callback redirects, access boundaries, reconciliation and logs. |
| Production | The repository includes [VPS Compose](compose.vps.yaml) and a [Caddy configuration](deploy/vps/Caddyfile). Promote only after production release gates have been verified. |

For VPS configuration, start from [deploy/vps/env.example](deploy/vps/env.example). Validate the result with `docker compose --env-file .env.vps -f compose.vps.yaml config --quiet`, then use the same environment file and profile with `up -d --build`, `ps` and `logs --tail=100`. Keep both services and the SQLite volume intact across updates. If a deployment requires migration, take a verified backup first and rehearse on a separate copy. The [VPS guide](docs/deployment/personal-vps.md) contains legacy PostgreSQL examples. Use the current Compose and SQLite configuration for this checkout.

The root `npm run build` and `npm start` scripts provide a hosting-panel entry point through [scripts/build-panel.mjs](scripts/build-panel.mjs) and [server.js](server.js). For installations pinned to checked-in dependencies, prefer the frontend lockfile. Monitor `/api/healthz`, container health and reconciliation errors. Establish SQLite backup and restore procedures before storing real data.

## Development team

| Member | Role | Primary responsibilities |
| --- | --- | --- |
| **Võ Xuân Cường** | **Team Leader, AI & Financial Forecasting, UI/UX Lead** | Coordinates delivery and technical direction. Develops AI, financial analysis and forecasting, guides the shared user experience across the workspace and Super Admin, and coordinates integration and quality. |
| **Ngô Trần Bách** | Backend Developer & QR Integration | Develops APIs, server-side business logic and data handling. Works on QR payment flows, API integration and ledger integrity checks. |
| **Lê Quốc Việt** | Frontend Developer & Integration Engineer | Builds pages and components, integrates backend APIs, handles UI state and responsive interactions, and resolves frontend/backend integration issues. |
| **Chu Trọng Anh** | Research & Quality Assurance | Researches user requirements and technical approaches, designs test cases, records issues and coordinates retesting. |
| **Ngô Thị Thu Phương** | Content Development & Product Demonstration | Writes and edits product material, prepares user guidance, develops the demo script and coordinates the presentation with the technical team. |

## Roadmap

| State | Focus |
| --- | --- |
| Implemented for the project workflow | Core workspace, local AI extraction, deterministic forecasts, operational exports, administration interfaces and QR/OA integration code. |
| Needs verification | Consistent setup on a clean machine, AI04 runner compatibility, provider end-to-end validation, organization-level authorization coverage and restore drills. |
| Planned | Pilot with small wholesalers, measure time and error reductions, add evidence from real workflows with permission, and improve staged rollout and monitoring. |

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `npm ci` reports a missing root lockfile | Run `npm --prefix frontend ci`. The checked-in lockfile is under `frontend/`. |
| Frontend shows demo values or cannot reach the API | Check `NEXT_PUBLIC_USE_MOCKS`, proxy target, and backend health. Use one frontend origin for cookie-based sign-in. |
| Unexpected ledger contents | Check `CASHFLOW_DB_PATH`. `CASHFLOW_INIT` affects a newly initialized ledger. Preserve existing data and choose a separate path for demos. |
| Google or Zalo denies a redirect | Compare the complete configured callback URL with the one registered at the provider, including scheme, host, port and path. |
| QR appears but cash balance stays unchanged | Check for an authenticated callback and a matching reference and amount. Investigate review and duplicate statuses before reposting anything. |
| AI request times out or returns manual review | Confirm provider selection and credentials on the server. Use local mode for the synthetic reference workflow. |
| Command or instructions mention PostgreSQL | Check the active `backend/app/database.py` and Compose files. This checkout's default service is SQLite-backed. |

## Contributing

1. Start from the current team branch and create a focused feature or fix branch.
2. Document the expected behavior and add regression tests when the change touches an identified failure mode.
3. Run the checks for the affected module with synthetic data. Include commands, results and limits in the pull request.
4. Ask a teammate to review payment, permissions or schema changes before merging. Keep credentials, customer data, ledger copies and generated build files out of Git.

Use repository access provided by the team. Confirm with the maintainers before reusing or redistributing source.

## License

License: Not yet specified.

## Contact

For implementation and documentation questions, use the team's existing project channel or contact **Võ Xuân Cường**, the team lead. No public support address is documented.
