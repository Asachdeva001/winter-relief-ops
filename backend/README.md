# Blanket Run — Backend Foundation (Phase 2A)

AWS SAM scaffold for **Blanket Run** targeting `ap-south-1` (Mumbai).

> **Status:** Foundation scaffold only. No business APIs implemented and no AWS resources deployed yet.

## Stack
- **IaC:** AWS SAM (`template.yaml`)
- **Compute:** AWS Lambda (`nodejs22.x`, `arm64`, TypeScript bundled via `esbuild`)
- **API:** Amazon API Gateway (HTTP API v2)
- **Database:** 5 Amazon DynamoDB tables (`PAY_PER_REQUEST`, PITR, SSE, Streams)
  1. `BlanketRunInventory-${Environment}`
  2. `BlanketRunShelters-${Environment}`
  3. `BlanketRunPickups-${Environment}` *(pickup `META` records + `COUNTER#PICKUP`)*
  4. `BlanketRunVolunteers-${Environment}`
  5. `BlanketRunActivities-${Environment}` *(dedicated audit trail for all entities, with `GSI-ByEntity` & TTL)*
- **Auth (planned Phase 2C):** Amazon Cognito JWT authorizer on HTTP API
- **Frontend Hosting (planned):** AWS Amplify Hosting

## Local Prerequisites
- Node.js 22+
- AWS CLI v2 (configured for `ap-south-1`)
- AWS SAM CLI
- Docker (for `sam local start-api` / DynamoDB Local)

## Commands (Do Not Deploy Yet)
```powershell
cd backend
npm install
npm run typecheck
sam validate --lint
```

## Volunteer Availability Rules (Decision A)
Availability is separated from claimed workload:
- **Available:** accepting assignments (including volunteers with a `Claimed` pickup not yet started)
- **On Delivery:** currently delivering an `In Transit` pickup
- **Off Duty:** not accepting assignments
- **Claim rule:** new pickup claims are accepted **only** when `availability === 'Available'` **and** `activeAssignments < maxActiveAssignments` (default `2`).

## Notes on Atomic Transactions
- **Pickup creation** uses `TransactWriteItems` across `BlanketRunInventory` (`availableQuantity >= :units`), `BlanketRunShelters` (`outstandingBlankets/Jackets >= :units`), `BlanketRunPickups` (`attribute_not_exists(pickupId)`), and `BlanketRunActivities`.
- **Pickup claiming** uses `TransactWriteItems` across `BlanketRunPickups` (`status = 'Pending' AND attribute_not_exists(assignedVolunteerId)`), `BlanketRunVolunteers` (`availability = 'Available' AND activeAssignments < maxActiveAssignments`), and `BlanketRunActivities`.
- **No secrets** should ever be committed to this directory. Runtime table names are injected by CloudFormation/SAM via environment variables.

## Role Hardening & Administrative Coordinator Promotion (Phase 2D.1)
- **Self-registration:** Cognito's `PostConfirmation` trigger (`src/handlers/postConfirmation.ts`) adds confirmed signups **only** to the `Volunteer` group — never `Coordinator`.
- **Volunteer profile setup:** Newly confirmed volunteers call `POST /volunteers/onboard` with their verified JWT (`sub` and `email` derived from token claims; defaults to `Off Duty`, `0` active runs, `0` completed deliveries).
- **Fail-closed group policy:** Missing group, unknown group, or conflicting membership in both `Coordinator` and `Volunteer` results in `403 FORBIDDEN`.
- **No public role-management endpoint exists.** To promote an existing verified user to `Coordinator` administratively:
  1. Verify the user's identity and business authorization out-of-band.
  2. Remove `Volunteer` group membership:
     ```powershell
     aws cognito-idp admin-remove-user-from-group --region ap-south-1 --user-pool-id <UserPoolId> --username <email> --group-name Volunteer
     ```
  3. Add `Coordinator` group membership:
     ```powershell
     aws cognito-idp admin-add-user-to-group --region ap-south-1 --user-pool-id <UserPoolId> --username <email> --group-name Coordinator
     ```
  4. Require the user to sign out and re-authenticate (or refresh tokens) so the old `Volunteer` JWT is replaced.
  5. Verify the resulting group membership:
     ```powershell
     aws cognito-idp admin-list-groups-for-user --region ap-south-1 --user-pool-id <UserPoolId> --username <email>
     ```

## Pre-Deployment Configuration Notes (Phase 2F.1)
- **Cognito Hosted UI domain (`CognitoDomainPrefix`):** Defaults to `''` so the template stays reusable without colliding globally, **but the React SPA requires `VITE_COGNITO_DOMAIN`**. Always pass a globally unique lowercase alphanumeric/hyphen prefix (1–63 chars, no reserved terms like `aws`, `amazon`, or `cognito`) via `--parameter-overrides`:
  ```powershell
  # Ensure local esbuild is on PATH if not installed globally
  $env:PATH = "$PWD\node_modules\.bin;" + $env:PATH
  sam build --region ap-south-1

  sam deploy `
    --stack-name blanket-run-dev `
    --region ap-south-1 `
    --resolve-s3 `
    --capabilities CAPABILITY_IAM `
    --parameter-overrides `
      Environment=dev `
      MaxVolunteerActiveAssignments=2 `
      CorsAllowedOrigin=http://localhost:5173 `
      CognitoCallbackUrls=http://localhost:5173/ `
      CognitoLogoutUrls=http://localhost:5173/ `
      CognitoDomainPrefix=blanket-run-dev-<your-unique-suffix>
  ```
- **Callback URLs:** `CognitoCallbackUrls` and `CognitoLogoutUrls` now both default to `http://localhost:5173/`, matching `.env.example` (`VITE_COGNITO_REDIRECT_SIGN_IN` / `VITE_COGNITO_REDIRECT_SIGN_OUT`). Update them to your Amplify HTTPS URL once the frontend is hosted.
- **API Gateway throttling:** `BlanketRunHttpApi` configures `DefaultRouteSettings` with `ThrottlingRateLimit: 50` req/s and `ThrottlingBurstLimit: 100`.
- **Lambda bundling (`esbuild`):** SAM's `NodejsNpmEsbuildBuilder` emits standalone CommonJS `.js` bundles without copying `backend/package.json` (`"type": "module"`), so Node.js 22 loads them as CJS cleanly.
