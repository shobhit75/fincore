# FinCore Web Portal

FinCore is a responsive educational simulation of a digital wallet. This repository contains the Project 1 frontend: a customer portal and an operations portal built with Next.js App Router, TypeScript, Tailwind CSS, TanStack Query, React Hook Form, and Zod.

The portal intentionally does not handle real money. Balances and events are deterministic mock fixtures that mirror the future API shape, while the UI keeps status, validation, loading, empty, network-error, and role-boundary states visible.

## Run locally

```bash
pnpm install
pnpm dev
```

Then open `http://localhost:3000/dashboard`.

## Demo walkthrough

Start at the dashboard. Use the left rail to explore wallets, activity, beneficiaries, statements, disputes, and security. The **Demo state** control on customer pages switches between live, loading, empty, and error states. The transfer flow at `/transfers/new` validates the amount, destination, and note before a review step; confirming shows a processing result and a stable demo idempotency key.

Use the persona switcher in the left rail to change from Customer to Operations. Operations routes intentionally show a 403-style access-denied surface while the Customer persona is active. The Operations persona unlocks risk alerts, dispute review, reconciliation, settlement status, audit log, reports, customer search, and transaction investigation.

## Project structure

- `app/` contains the App Router layout, catch-all route, global styles, and root redirect.
- `components/portal-app.tsx` contains the route-aware shell and demo screens.
- `components/ui.tsx` contains reusable buttons, fields, state surfaces, badges, and metrics.
- `lib/mock-data.ts` contains deterministic customer and operations fixtures.
- `lib/validation.ts` contains Zod contracts for transfer, beneficiary, and dispute forms.
- `docs/assessments/01-frontend.md` explains the design and known limitations.
- `public/manus-routes.json` lists the implemented routes for managed preview tooling.

## Future API integration

Replace `lib/mock-data.ts` with an API client under `/api/v1` and keep the same UI contracts. The production integration should use secure HTTP-only cookies, CSRF protection for state-changing requests, server-enforced permissions, request IDs in friendly errors, and one idempotency key per transfer request reused on retry. The frontend must never calculate authoritative balances or show a transfer as completed before the API confirms it.
