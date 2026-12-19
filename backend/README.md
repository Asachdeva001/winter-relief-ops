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
