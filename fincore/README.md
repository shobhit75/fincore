# FinCore Web Portal

FinCore is a responsive educational simulation of a digital wallet. This repository contains the Project 1 frontend: a customer portal and an operations portal built with Next.js App Router, TypeScript, Tailwind CSS, TanStack Query, React Hook Form, and Zod.

The portal intentionally does not handle real money. Its customer sign-in, wallet list, balances, statement lines, beneficiaries and transfer workflows use the canonical FinCore customer REST API when configured. Disputes, profile/security preferences and non-customer operations screens remain prototype surfaces; they must not be treated as authoritative account records.

## Run locally

```bash
pnpm install
pnpm dev
```

Then open `http://localhost:3000/dashboard`.

## Authenticated API mode

Create `.env.local` from `.env.example` and configure:

```dotenv
FINCORE_API_ORIGIN=http://localhost:3001
NEXT_PUBLIC_MANUS_PROJECT_ID=your-public-application-id
NEXT_PUBLIC_MANUS_OAUTH_PORTAL_URL=https://your-identity-provider
```

Run the canonical API on port 3001 and the Next.js portal on port 3000. From the repository root, start the backend in one terminal with `cd fincore-completed` then `PORT=3001 pnpm dev` (PowerShell: `$env:PORT=3001; pnpm dev`). Start the portal in another terminal with `cd fincore` then `pnpm dev`. The browser calls the portal's same-origin `/api/v1/customer/*` routes; a Next.js route handler forwards only allowlisted customer API paths and the OAuth callback to `FINCORE_API_ORIGIN`. Mutating browser requests must carry the portal's same-origin `Origin`. The API origin is server-only and must not be prefixed with `NEXT_PUBLIC_`.

Sign-in reuses the canonical OAuth state/nonce flow and the API's HTTP-only `webdev_app_session` cookie. The portal does not store session bearer tokens in browser storage and does not allow a local Customer/Operations persona switch. The canonical API persists each accepted browser session in MySQL, binding the owning user, JTI, expiry and SHA-256 hash of the exact signed token. Logout revokes the current session in that registry; the API also supports customer-scoped active-session inventory and revocation of other sessions. The customer middleware remains the authority for wallet ownership and authorization.

API-backed customer workflows include the dashboard, wallet list/detail, transfer list/create, beneficiary list/create and wallet statements. The `/transactions` route currently shows transfer activity only. Disputes, profile/security preferences and operations routes outside the canonical operator application remain prototype surfaces.

The portal requires an already provisioned customer account with role `user` and at least one wallet assignment to create transfers. Beneficiaries are internal sandbox wallet handles; they do not verify a real-world bank-account holder or UPI recipient.

## Demo walkthrough

After the identity provider returns you to the portal, use the dashboard to inspect the wallets assigned to your account. Add an existing sandbox wallet handle as a beneficiary, then create a transfer. The transfer form reuses the same idempotency key after an uncertain response; a changed request receives a new key.

Prototype-only screens are explicitly labelled. Customer sessions are denied access to administrator-only operations APIs. Staff operations use the separately authenticated canonical operator application.

## Project structure

- `app/` contains the App Router layout, catch-all route, global styles, and root redirect.
- `components/portal-app.tsx` contains the route-aware shell and demo screens.
- `components/ui.tsx` contains reusable buttons, fields, state surfaces, badges, and metrics.
- `lib/mock-data.ts` contains deterministic customer and operations fixtures.
- `lib/validation.ts` contains Zod contracts for transfer, beneficiary, and dispute forms.
- `docs/assessments/01-frontend.md` explains the design and known limitations.
- `public/manus-routes.json` lists the implemented routes for managed preview tooling.

## Safety boundary

FinCore is an educational simulation, not a regulated banking service. Use disposable test data only. Do not connect real customer, bank or card data, and do not process real funds.
