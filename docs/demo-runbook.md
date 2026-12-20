# Blanket Run — Hackathon Demo Runbook

**Live Application:** https://master.d2o4cwv4i68p13.amplifyapp.com/  
**Repository:** `D:\WinterHacks\blanket-run` (`master`)  
**AWS Region:** `ap-south-1` (Mumbai) | **Stack:** `blanket-run-dev`

> **Safety reminder:** Never display `.env` contents, JWTs, Cognito tokens, AWS credentials, or real personal emails/phone numbers during a live demo. Use dedicated synthetic/demo accounts and clearly synthetic records only.

---

## 1. Overview

Blanket Run is a serverless humanitarian logistics platform connecting:

1. **Collection Points (Inventory)** — blanket & jacket stock across regional hubs.
2. **Shelters** — nightly requests with priority tiers (`Critical`, `High`, `Medium`, `Low`) and transactionally reconciled fulfillment counts (`required = allocated + fulfilled + outstanding`).
3. **Volunteers** — self-onboarded responders with Cognito RBAC, `Available` / `On Delivery` / `Off Duty` states, and a hard limit of **2 active assignments**.

Every critical mutation runs inside an **Amazon DynamoDB `TransactWriteItems`** transaction with idempotency keys and optimistic concurrency (`version`).

---

## 2. Prerequisites & Local Setup

- Node.js `>= 22` and npm
- Docker Desktop (only required for DynamoDB Local integration tests)
- For local frontend against the deployed backend: root `.env` copied from `.env.example` (never committed).

### Run local verification (zero AWS writes)

```powershell
# Frontend tests, lint, and production build
cd D:\WinterHacks\blanket-run
npm test
npm run lint
npm run build

# Backend typecheck and unit tests
cd D:\WinterHacks\blanket-run\backend
npm run typecheck
npm test

# Backend DynamoDB Local integration suite (requires Docker container on localhost:8000)
$env:DYNAMODB_LOCAL_ENDPOINT = "http://localhost:8000"
npm run test:integration
```

Start the frontend dev server locally (when `.env` is configured):

```powershell
cd D:\WinterHacks\blanket-run
npm run dev
```

---

## 3. Isolated Synthetic Demo Dataset

An isolated, deterministic synthetic fixture lives in [src/data/demoScenario.ts](file:///d:/WinterHacks/blanket-run/src/data/demoScenario.ts) and is mirrored in the DynamoDB Local acceptance suite [backend/tests/integration/phase34.acceptance.dynamodbLocal.test.ts](file:///d:/WinterHacks/blanket-run/backend/tests/integration/phase34.acceptance.dynamodbLocal.test.ts).

> **Important:** `demoScenario.ts` is **strictly test/local-only**. Production builds never import it and never fall back to mock data when API calls or environment variables fail.

### Topology (3 Hubs · 4 Shelters · 4 Volunteers · 6 Pickups)

| Entity | Count | Details |
| --- | --- | --- |
| Donation Hubs | 3 (6 inventory rows) | **Central Community Hall** (120B / 70J avail; 30B / 15J reserved), **Northside Library Depot** (80B / 45J avail; 20B reserved), **Eastside Civic Annex** (55B / 35J avail; 0 reserved) |
| Shelters | 4 | **Mercy Creek Night Shelter** (`Critical`, `Open`), **Pinewood Family Refuge** (`High`, `In Transit`), **Harbor Veterans Lodge** (`Medium`, `Partially Fulfilled`), **Southside Hope Station** (`Low`, `Fulfilled`) |
| Volunteers | 4 (synthetic `@example.test`, `555-010-xxxx`) | **Asha Verma (Demo)** (`Available`, `1/2`), **Tomas Rivera (Demo)** (`On Delivery`, `1/2`), **Noor Haddad (Demo)** (`Available`, `0/2`), **Kieran Patel (Demo)** (`Off Duty`, `0/2`) |
| Pickups | 6 (all 5 lifecycle states) | `BR-D101` (`Pending`, 30B), `BR-D102` (`Claimed`, 15J), `BR-D103` (`In Transit`, 20B), `BR-D104` (`Delivered`, 25B), `BR-D105` (`Delivered`, 15J), `BR-D106` (`Cancelled`, 10J restored) |

### Expected Baseline KPIs

- **Available Units:** `255` blankets · `150` jackets (`405` total)
- **Reserved Units:** `50` blankets · `15` jackets (`65` total — equals `30 + 20 + 15` across active pickups)
- **Active Shelter Requests:** `3` (`1` Critical)
- **Pending Pickups:** `1`
- **Claimed / In Transit:** `2` (`1` Claimed + `1` In Transit on backend summary)
- **Completed Deliveries:** `2`
- **Available Volunteers:** `2`

### Reset & Validation

- **Local unit/domain fixtures:** `cloneDemoScenario()` returns a fresh `structuredClone` per test. Run `validateScenarioInvariants(state)` to assert every invariant.
- **DynamoDB Local E2E suite:** Creates ephemeral timestamped tables in `beforeEach` and deletes all 5 tables in `finally` — zero lingering state.
- **Live AWS:** Never seed or overwrite live DynamoDB automatically. Perform live demo mutations only with approved test accounts and clean up by cancelling/reconciling test pickups manually.

---

## 4. Synthetic Demo Roles

| Role | Cognito Group | Permissions |
| --- | --- | --- |
| **Coordinator** | `Coordinator` | Full Overview dashboard, log donations, adjust stock (`-5`/`+5`), create/update shelter requests, schedule/assign/release/cancel pickups, view all volunteers & pickups, audit trail |
| **Volunteer** | `Volunteer` | View Inventory/Shelters, self-onboard (`POST /volunteers/onboard`), update **own** availability, view **Pending + own** pickups only, claim eligible pickups (max 2 active), start transit, mark delivered |

*Fail-closed policy:* Missing group, unknown group, or conflicting membership (`Coordinator` + `Volunteer`) blocks access at both API Gateway/Lambda and the React `AuthGate`.

---

## 5. Step-by-Step Walkthroughs

### Coordinator Walkthrough

1. Sign in via Cognito Hosted UI (Auth Code + PKCE). Land on **Overview** (`/`) showing 4 KPI cards, urgent shelters, inventory summary, unclaimed queue, and recent activity.
2. Open **Inventory**: filter by item type/district/stock level; click **Log Donation** to add incoming stock (uses `Idempotency-Key` and optimistic `version`).
3. Open **Shelters**: verify `Fulfilled` cannot be manually selected while undelivered units remain.
4. Open **Pickups**: click **Schedule Pickup** -> select hub & shelter -> observe client-side stock and outstanding demand hint -> submit.
   - Verify available stock decreases by `unitCount` and reserved stock increases by `unitCount`.
5. Release a `Claimed` pickup -> returns to `Pending`, volunteer active count drops by 1, stock remains reserved.
6. Cancel a `Pending` pickup -> confirm inside the cancellation modal -> reserved stock returns to available and shelter demand reopens.
7. Open **Activities**: note the **Date (UTC)** selector partitioning records by UTC calendar day and verifying `actorName` never exposes email addresses.

### Volunteer Walkthrough

1. Sign in with a `Volunteer` account. On first login, complete **Volunteer Profile Onboarding** (`Off Duty`, `0` active runs).
2. Switch availability from **Off Duty** -> **Available** on **My Profile**.
3. Open **Pickups**: verify only `Pending` (unassigned) pickups and the volunteer's own assigned pickups are visible.
4. Click **Claim Pickup** -> pickup moves to `Claimed`, volunteer workload becomes `1/2`, status remains `Available` until transit.
5. Click **Start Transit** -> status moves to `In Transit`.
6. Click **Mark Delivered** -> reserved stock decrements permanently, shelter fulfillment increments (auto-transitions to `Partially Fulfilled` or `Fulfilled`), volunteer workload decrements, and completed deliveries increments.
7. Attempt to switch to **Off Duty** while holding an active assignment -> blocked with HTTP `409`.

---

## 6. Recommended 3–5 Minute Hackathon Presentation Sequence

1. **Problem & Architecture (45s):** Explain the 3-sided humanitarian coordination gap and show the serverless AWS stack (Amplify Hosting with strict CSP, Cognito PKCE + RBAC, HTTP API, 19 arm64 Lambdas, 5 DynamoDB tables, CloudWatch free-tier observability).
2. **Coordinator Overview & Atomic Scheduling (60s):** Show live KPIs, urgent shelters, and inventory. Schedule a new pickup and immediately point out reserved stock increasing and shelter outstanding demand decreasing in one atomic transaction.
3. **Volunteer Claim & Delivery Lifecycle (90s):** Switch to a Volunteer session (second browser profile). Claim the pickup, start transit, and mark delivered. Show the shelter auto-updating and the volunteer's completed count incrementing.
4. **Data Integrity & Concurrency Guarantee (45s):** Highlight the real-time invariants (`required = allocated + fulfilled + outstanding`, max 2 active runs, Off Duty guard, cancel confirmation modal, duplicate-delivery prevention) backed by DynamoDB Local concurrency tests (`Promise.allSettled` race tests).
5. **Security & Observability Close (30s):** Note zero secrets in Git, actor email privacy redaction, strict CSP headers live on Amplify, structured redacted logs, CloudWatch dashboard (39 refs / 35 unique base metrics ≤ 50 free tier), and 8 alarms (10 metrics ≤ 10 free tier) routing to SNS.

---

## 7. Known Limitations & Troubleshooting

- **UTC Date Partitioning on Activities:** `GET /activities` queries daily UTC partitions (`ACTIVITY#YYYY-MM-DD`). Events created between `00:00–05:30 IST` appear under the previous UTC calendar date. Select that date in the **Date (UTC)** picker.
- **No Unbounded Table Scans:** Normal pickup/activity queries use GSIs (`GSI-ByStatusPriority`, `GSI-ByVolunteer`, `ACTIVITY#YYYY-MM-DD`).
- **Two-Role Demo Switching:** Use an incognito/secondary browser profile for the Volunteer account so Cognito PKCE sessions don't collide.
- **401 vs 403 Errors:** A `401` redirects to sign-in (`Session expired`). A `403` displays an error toast without signing the user out.
- **409 Conflict:** Indicates concurrent state change (optimistic version mismatch, double claim, or invalid transition). The UI automatically refreshes live data after a `409`.
- **Hosted Browser Verification:** Automated Chrome DevTools browser checks were not executed in this environment because Chrome remote debugging was unavailable; perform one quick manual login + DevTools Console CSP check on the live Amplify URL before presenting.
