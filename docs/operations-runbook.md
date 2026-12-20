# Blanket Run — Operations Runbook

> **Scope:** Operational guide for the `blanket-run-dev` deployment (`ap-south-1`, Mumbai). Keep all actions safe, auditable, and privacy-preserving. **Never** paste credentials, tokens, `.env` values, or personal contact data into tickets, logs, or screenshots.

---

## A. System Overview

| Layer | Service / Resource | Notes |
|---|---|---|
| **Frontend** | AWS Amplify Hosting (`d2o4cwv4i68p13`, branch `master`) | `https://master.d2o4cwv4i68p13.amplifyapp.com/` · SPA rewrite to `/index.html` · security headers via `customHttp.yml` |
| **Auth / RBAC** | Amazon Cognito (`ap-south-1_lWYyn1qkm`, domain `blanket-run-dev-a7k9m2`) | Public SPA client (Auth Code + PKCE), groups `Coordinator` & `Volunteer`, `PostConfirmation` trigger assigns `Volunteer` only |
| **API** | API Gateway HTTP API v2 (`viu72ku878`, stage `dev`) | Default JWT authorizer (`GET /health` public), throttling `50 rps / 100 burst`, JSON access logs at `/aws/apigateway/blanket-run-dev/access` |
| **Compute** | 19 AWS Lambda functions (`nodejs22.x`, `arm64`, `256 MB`, `10 s` timeout) | Critical transactional handlers: `create-pickup`, `claim-pickup`, `release-pickup`, `update-pickup-status`, `dashboard-summary`, `post-confirmation` |
| **Database** | 5 DynamoDB tables (`PAY_PER_REQUEST`, PITR, SSE, `Retain`) | `BlanketRunInventory-dev`, `BlanketRunShelters-dev`, `BlanketRunPickups-dev`, `BlanketRunVolunteers-dev`, `BlanketRunActivities-dev` |
| **Observability** | CloudWatch Dashboard (`BlanketRun-dev-Operations`), 8 Alarms (10 metrics), 30-day log retention | Free-tier optimized: Lambda alarms/widgets use region-wide `ap-south-1` aggregates; structured JSON logs include `requestId` + `traceId` |
| **Alerting** | SNS topic (`blanket-run-dev-alerts`) | Optional confirmed email subscription (never hardcoded) |
| **Tracing** | AWS X-Ray | Active on all 19 Lambdas with default `5%` sampling / `1 rps` reservoir |

---

## B. Health Checks

1. **Frontend availability:**
   ```powershell
   curl.exe -s -o NUL -w "GET / -> %{http_code} %{content_type}`n" "https://master.d2o4cwv4i68p13.amplifyapp.com/"
   curl.exe -s -I "https://master.d2o4cwv4i68p13.amplifyapp.com/"
   ```
   Expect `200 text/html` plus HSTS, CSP, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`.

2. **Backend health & unauthenticated gate:**
   ```powershell
   curl.exe -s -i "https://viu72ku878.execute-api.ap-south-1.amazonaws.com/dev/health"
   curl.exe -s -o NUL -w "GET /pickups (no JWT) -> %{http_code}`n" "https://viu72ku878.execute-api.ap-south-1.amazonaws.com/dev/pickups"
   ```
   Expect `200 OK` JSON with `x-content-type-options: nosniff` on `/health`, and `401` on `/pickups`.

3. **API Gateway, Lambda, and DynamoDB health:**
   - Open CloudWatch Dashboard **`BlanketRun-dev-Operations`** in `ap-south-1`.
   - Confirm `5xx` = `0`, Lambda `Errors` = `0`, DynamoDB `ReadThrottleEvents`/`WriteThrottleEvents` = `0`.
   - Check Alarms panel shows all 8 alarms in **`OK`** state.

4. **Recent activity:**
   - Sign in as Coordinator → open **Activities** (note: daily partition is **UTC**, so events between `00:00` and `05:30 IST` appear under the previous UTC date).

---

## C. Common Incidents

### 1. Frontend Unavailable
- **Symptoms:** Non-200 response, blank page, or outdated build on Amplify URL.
- **Likely causes:** Failed Amplify build, missing `VITE_*` env vars, bad rewrite/header rule.
- **Diagnostics:** `aws amplify list-jobs --app-id d2o4cwv4i68p13 --branch-name master --region ap-south-1 --max-results 5`; inspect failed build step in Amplify Console.
- **Safe remediation:** Roll back to the last `SUCCEED` job in Amplify Console or fix & push to `master`.
- **Verification:** `GET /` and `/auth/callback` return `200 text/html`, JS/CSS load cleanly, zero console CSP errors.
- **Escalation:** Escalate to repository owner / AWS account admin if Amplify service health in `ap-south-1` shows degradation.

### 2. Cognito Login Failure
- **Symptoms:** `redirect_mismatch`, `invalid_request`, expired code, or `403 FORBIDDEN` after login.
- **Likely causes:** Callback/logout URL mismatch, stale JWT after role promotion, conflicting group membership, missing `PostConfirmation` trigger execution, or 50 emails/day default sender limit.
- **Diagnostics:** Check `aws cognito-idp describe-user-pool-client` (verify `CallbackURLs` / `LogoutURLs` match trailing `/` exactly), `admin-list-groups-for-user`, and `/aws/lambda/blanket-run-post-confirmation-dev`.
- **Safe remediation:** Sign out and re-authenticate for fresh JWT claims; ensure user is in **exactly one** group (`Coordinator` **or** `Volunteer`); align callback URLs via `sam deploy` if origin changed.
- **Verification:** `/oauth2/authorize` returns `302` to `/login`; login lands on the expected role dashboard.
- **Escalation:** If `COGNITO_DEFAULT` hits 50 emails/day, configure Amazon SES before continuing bulk signups.

### 3. API 5XX Errors
- **Symptoms:** `ApiGateway5xxAlarm` triggers; UI displays server error banner.
- **Likely causes:** Unhandled Lambda exception, missing env var, DynamoDB error, or timeout (`10 s`).
- **Diagnostics:** Query `/aws/apigateway/blanket-run-dev/access` for `status >= 500` to capture `requestId` and `routeKey`, then filter matching Lambda log group by that `requestId`.
- **Safe remediation:** Identify root cause via `requestId` / `traceId` in X-Ray; roll back bad deployment via CloudFormation if introduced by a recent deploy.
- **Verification:** `5xx` returns to `0`; affected endpoint returns expected `2xx`/`4xx`.
- **Escalation:** Escalate immediately if `5xx` persists >10 minutes or affects core pickup/claim routes.

### 4. Lambda Errors
- **Symptoms:** `LambdaErrorsAlarm` triggers; structured `ERROR` JSON entries appear in `/aws/lambda/blanket-run-*-dev`.
- **Likely causes:** Code regression, schema mismatch, IAM permission denial, or transient AWS service error.
- **Diagnostics:** Use CloudWatch Logs Insights on `/aws/lambda/blanket-run-*-dev`:
  `fields @timestamp, service, requestId, traceId, message, meta.error.name | filter level = "ERROR" | sort @timestamp desc | limit 25`
- **Safe remediation:** Fix underlying bug and redeploy via `sam deploy`, or roll back template/code. Never silence errors or disable auth checks.
- **Verification:** Alarm returns to `OK`; `Errors` = `0` over two consecutive 5-minute windows.
- **Escalation:** Escalate if error involves `AccessDeniedException` or transaction corruption.

### 5. Lambda Throttling
- **Symptoms:** `LambdaThrottlesAlarm` triggers; `429` or `503` responses spike.
- **Likely causes:** Burst exceeding account concurrency limit or sudden traffic spike.
- **Diagnostics:** Check `Throttles` and `ConcurrentExecutions` on the Dashboard + API Gateway access log `routeKey` counts.
- **Safe remediation:** Verify no retry loop in client; request Lambda account concurrency increase if legitimate load, or tighten API Gateway `DefaultRouteSettings` throttling temporarily.
- **Verification:** `Throttles` drops to `0`; API latency normalizes.
- **Escalation:** Escalate to account admin if runaway client traffic is suspected.

### 6. DynamoDB Throttling
- **Symptoms:** `DynamoDbReadThrottleAlarm` / `DynamoDbWriteThrottleAlarm` triggers; elevated API latency or `5xx`.
- **Likely causes:** Sudden hot-partition burst on `PAY_PER_REQUEST` table or exceeding rapid-scale threshold.
- **Diagnostics:** Inspect DynamoDB widget on Dashboard to identify which table and operation (`ReadThrottleEvents` vs `WriteThrottleEvents`) is spiking.
- **Safe remediation:** Confirm SDK retries are absorbing brief spikes; review access logs for abusive caller/query patterns; optimize hot-key queries rather than adding table scans.
- **Verification:** Throttle events return to `0` and `SuccessfulRequestLatency` stabilizes.
- **Escalation:** Escalate if throttling continues >15 minutes on sustained legitimate load.

### 7. Pickup Claim Conflicts
- **Symptoms:** HTTP `409 CONFLICT` when claiming a pickup.
- **Likely causes:** Expected atomic concurrency behavior (two volunteers racing for the same pickup), volunteer already at `maxActiveAssignments` (`2`), or volunteer `Off Duty` / `On Delivery`.
- **Diagnostics:** Inspect pickup `status`/`assignedVolunteerId`/`version` and volunteer `availability`/`activeAssignments`.
- **Safe remediation:** Refresh UI list; assign an eligible `Available` volunteer with `< 2` active assignments. Do **not** manually edit DynamoDB items to force claims.
- **Verification:** Pickup has exactly one assigned volunteer; `activeAssignments` matches their `Claimed`/`In Transit` pickups.
- **Escalation:** Escalate only if `activeAssignments` disagrees with actual active pickup count.

### 8. Inventory Reservation Conflicts
- **Symptoms:** HTTP `409 VERSION_CONFLICT` or `INSUFFICIENT_INVENTORY` during pickup creation or stock adjustment.
- **Likely causes:** Concurrent update incremented `version`, or requested units exceed `availableQuantity`.
- **Diagnostics:** Read `BlanketRunInventory-dev` and active `Pending`/`Claimed`/`In Transit` pickups for that `(hubId, itemType)`.
- **Safe remediation:** Refresh inventory view to obtain latest `version` and retry legitimately; replenish stock via `POST /inventory/donations` if truly low.
- **Verification:** `reservedQuantity === SUM(unitCount)` of active pickups for that `(hubId, itemType)`.
- **Escalation:** Escalate immediately if reconciliation fails (indicates invariant bug).

### 9. Activity Feed Inconsistency
- **Symptoms:** Expected event missing on the **Activities** page.
- **Likely causes:** Viewing wrong **UTC** date partition (common between `00:00` and `05:30 IST`), pagination not loaded, or event TTL expired (90 days).
- **Diagnostics:** Check the date picker for the UTC date of the action; inspect `/aws/lambda/blanket-run-list-activities-dev` for `400`/`500` errors.
- **Safe remediation:** Select the matching UTC date or filter by entity type/ID. Note that legacy pre-Phase 3.2 records display `'Authorized User'` when redacted.
- **Verification:** Event appears in reverse chronological order with no email/`actorId` exposed.
- **Escalation:** Escalate if a committed mutation lacks an activity row (transaction invariant check).

### 10. Missing SNS Notifications
- **Symptoms:** Alarm enters `ALARM` state, but no email arrives.
- **Likely causes:** `AlertEmailAddress` was left empty at deploy time, email subscription is still `PendingConfirmation`, or email landed in spam/junk.
- **Diagnostics:** `aws sns list-subscriptions-by-topic --topic-arn <AlertsTopicArn> --region ap-south-1` — check `SubscriptionArn` is not `PendingConfirmation`.
- **Safe remediation:** Click the AWS SNS confirmation link in the inbox (and check spam), or create a confirmed subscription manually via Console.
- **Verification:** Run a controlled test alarm state change (`aws cloudwatch set-alarm-state` during maintenance) and confirm email receipt.
- **Escalation:** Check topic policy if CloudWatch reports permission errors publishing to `blanket-run-dev-alerts`.

### 11. Unexpected AWS Spending
- **Symptoms:** `BlanketRun-Monthly-Guardrail` email alert at 80% ($4) or 100% ($5).
- **Likely causes:** Repeated Amplify builds, high log ingestion/X-Ray volume, traffic spike, or leftover test resources.
- **Diagnostics:** Open **AWS Cost Explorer** (group by Service, last 14 days); check CloudWatch log `storedBytes`, Amplify build minutes, and X-Ray trace count.
- **Safe remediation:** Confirm log retention (`30d`), X-Ray sampling (`5%`), and API throttling (`50 rps`); pause abusive traffic or remove unused test stacks/branches. Remember: **AWS Budgets notify, they do not cap spend**, and data may lag up to ~24 hours.
- **Escalation:** Immediately escalate to account owner if spending continues climbing or unknown resources appear.

---

## D. Recovery & Rollback

1. **Inspect last successful CloudFormation deployment & events:**
   ```powershell
   aws cloudformation describe-stacks --stack-name blanket-run-dev --region ap-south-1 --query "Stacks[0].[StackStatus,LastUpdatedTime]"
   aws cloudformation describe-stack-events --stack-name blanket-run-dev --region ap-south-1 --max-items 25 --output table
   ```
2. **Roll back a failed SAM deployment:**
   - CloudFormation automatically rolls back failed updates (`Disable rollback: False`).
   - To revert a successful but buggy release: check out the last known-good Git commit, run `sam build --region ap-south-1`, and re-run `sam deploy` preserving all stack parameters.
3. **Lambda versions/aliases:**
   - Current stack deploys `$LATEST` directly (no aliases/versions configured). Use Git-based rollback + `sam deploy` (or enable Lambda versions/aliases if moving to multi-stage production).
4. **Restore DynamoDB using Point-in-Time Recovery (PITR):**
   - **Always restore to a separate temporary table first** (never overwrite the live table blindly):
     ```powershell
     aws dynamodb restore-table-to-point-in-time `
       --source-table-name BlanketRunPickups-dev `
       --target-table-name BlanketRunPickups-dev-restore `
       --restore-date-time <ISO-8601-UTC> `
       --region ap-south-1
     ```
   - Verify restored item counts and cross-table invariants before deciding on any cutover:
     - `availableQuantity >= 0` & `reservedQuantity >= 0`
     - `reservedQuantity === SUM(unitCount)` of active pickups per `(hubId, itemType)`
     - `required === allocated + fulfilled + outstanding` per shelter
     - `activeAssignments === count(Claimed | In Transit)` per volunteer and `<= maxActiveAssignments`
     - `SUBLOCK#` maps 1:1 to volunteer profiles
   - **Never** patch live DynamoDB items directly to bypass transactional business rules.

---

## E. Investigating Slow Requests with AWS X-Ray

1. Find the slow request in `/aws/apigateway/blanket-run-dev/access` (`responseLatency` / `integrationLatency`) and copy its `requestId`.
2. Locate the matching JSON log line in `/aws/lambda/blanket-run-*-dev` to read its `traceId`.
3. Open **CloudWatch → X-Ray traces**, filter by `traceId` (note: default sampling is `5%` + `1 rps` reservoir, so very rare requests may not all be sampled).
4. Inspect subsegments: separate **Init (cold start)** vs **DynamoDB `TransactWriteItems` / `Query`** vs handler logic.
5. **Privacy rule:** Never attach emails, tokens, names, or payloads as X-Ray annotations or metadata.

---

## F. Security & Privacy Rules

- Never commit or share `.env`, access keys, secret keys, or session tokens.
- Never paste JWT tokens, cookies, or `Authorization` headers into logs, issues, or screenshots.
- Never expose `actorId` (Cognito `sub`) or user email addresses in activity logs or public responses.
- Never disable JWT authorization or weaken CORS/CSP to debug production issues.
- Use synthetic/non-sensitive data for demos and screenshots.

---

## G. Pre-Demo Operations Checklist

- [ ] Frontend loads cleanly at `https://master.d2o4cwv4i68p13.amplifyapp.com/` with zero DevTools Console or CSP errors.
- [ ] Coordinator and Volunteer logins succeed via Cognito Hosted UI (PKCE).
- [ ] Coordinator can create a pickup (inventory reserves & shelter allocates atomically).
- [ ] Volunteer can claim an eligible pickup (cannot claim others' runs or go `Off Duty` while assigned).
- [ ] `In Transit` → `Delivered` updates inventory, shelter fulfillment, and volunteer counters cleanly.
- [ ] **Activities** feed updates in order with zero emails/`actorId` exposed.
- [ ] CloudWatch Dashboard (`BlanketRun-dev-Operations`) opens cleanly with zero alarms in `ALARM`.
- [ ] No unexpected errors in `/aws/lambda/blanket-run-*-dev` or `/aws/apigateway/blanket-run-dev/access`.
- [ ] No sensitive information visible on screen before presenting.
