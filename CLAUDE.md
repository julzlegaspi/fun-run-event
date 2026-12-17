# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md


## Project

Fun Run event registration app. Events and their races are read from Postgres; signed-in runners register through a checkout that pays via HitPay's hosted checkout.

Stack: Next.js 16 (App Router, `src/` dir, TypeScript), React 19, Tailwind CSS v4 (via `@tailwindcss/postcss`), Better Auth (email + password), Drizzle ORM on Neon serverless Postgres. Path alias `@/*` → `src/*`.

## Commands

```bash
npm run dev          # dev server (also regenerates the Next.js block in AGENTS.md)
npm run build
npm run lint         # ESLint (next core-web-vitals + typescript configs)
npm run typecheck    # tsc --noEmit
npm test             # Vitest, whole suite (~30s); no network or real DB needed
npm run test:watch
npx vitest run tests/integration/checkout.test.ts   # one file; add -t "<name>" for one test
npm run check        # typecheck + lint + test

npm run auth:generate  # write Better Auth tables to src/db/schema/auth.ts
npm run db:generate    # create SQL migration in ./drizzle from schema changes
npm run db:migrate     # apply migrations
npm run db:push        # push schema directly (prototyping only)
npm run db:studio
npm run db:seed       # (re)insert the sample events; replaces rows with the same slugs
npm run user:role -- <email> admin   # set a user's role, e.g. to bootstrap the first admin
```

## Testing

**Run `npm test` (and `npm run typecheck`) after every change and before saying work is done. Every behaviour change or bug fix comes with a new or updated test.** This is enforced three ways:
- A Claude Code **Stop hook** (`.claude/hooks/run-tests.mjs`, registered in `.claude/settings.json`) runs `npm test` when a turn has changed `src/`, `tests/`, `drizzle/` or config, and blocks finishing on failure. It skips runs when nothing relevant changed since the last pass.
- A **pre-commit hook** (`simple-git-hooks`, configured in `package.json` and installed by `npm install`) runs typecheck + tests.
- **CI** (`.github/workflows/ci.yml`) runs lint, typecheck and tests on every push and PR.

Never weaken or delete a failing test just to get green. If a test exposes a real bug you're not fixing now, mark it `it.fails` with a `KNOWN BUG:` comment and tell the user.

Layout (Vitest, `vitest.config.mts`):
- `tests/unit/`: pure functions in `src/lib/*` and the query mappers.
- `tests/integration/`: real queries, server actions and route handlers against an in-memory Postgres. Call actions and handlers directly (`checkoutAction({}, formData({...}))`, `POST(new Request(...))`).
- `tests/global-setup.ts` runs the real `./drizzle` migrations into PGlite once and caches a snapshot in `node_modules/.cache/pglite` (keyed by a hash of `./drizzle`). Each test file gets its own copy, and `tests/setup.ts` truncates every table before each test. A new table must be added to `TABLES` in `tests/setup.ts`.
- `tests/setup.ts` also mocks these globally: `@/db` (the PGlite db), `@/lib/auth` (use `signInAs(user)` / `signOut()` from `tests/helpers/auth.ts`; `src/lib/session.ts` stays real, so access checks run against the DB), `next/navigation` (`redirect`/`notFound` throw; assert with `redirectOf()` / `expectNotFound()` from `tests/helpers/navigation.ts`), `next/headers`, `next/cache` and `@/lib/email`. `server-only` is aliased to an empty module.
- HitPay is never called for real. `global.fetch` is the fake in `tests/helpers/hitpay.ts`: register replies with `hitpay.on("POST", "/v1/...", { status, body })`, assert on `hitpay.requests`, and sign webhooks with `signJson()` / `signForm()`. Unregistered routes answer 404.
- `tests/helpers/factories.ts`: `createUser`, `createEvent` (published, 30 days out, one race by default), `insertOrder` (doesn't touch `spots_left`), `createPayoutAccount`, `linkOrganizer`, `runner`, `formData`, `runnerFields`.
- Env is fixed in `vitest.config.mts` (`.env` is never read). Use `vi.stubEnv` for per-test changes; it's restored automatically. `console.error`/`warn` are silenced spies, so assert on them where logging matters.

Env goes in `.env` (not `.env.local`): `drizzle.config.ts` loads it through `dotenv/config`, and `db:seed` passes it via `tsx --env-file`. Required: `DATABASE_URL` (Neon pooled connection string), `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`. For paid checkout: `HITPAY_API_KEY`, `HITPAY_SALT` (webhook salt) and optional `HITPAY_ENV=production` (sandbox otherwise). Optional `PLATFORM_COMMISSION_PERCENT` (default 5). See `.env.example`.

## Architecture

- **DB client** (`src/db/index.ts`): Drizzle over a Neon WebSocket `Pool`, deliberately not `neon-http`, because Better Auth's Drizzle adapter needs transactions. Throws at import time if `DATABASE_URL` is unset.
- **Schema** (`src/db/schema/`): `index.ts` is a barrel; every table file must be re-exported from it, since both the Drizzle client (`schema` option) and `drizzle.config.ts` read from this directory. `auth.ts` is generated by `npm run auth:generate` (re-run it whenever Better Auth plugins/config change); `events.ts` holds `events` 1→many `races`.
- **Auth server** (`src/lib/auth.ts`): `betterAuth` instance using `drizzleAdapter(db, { provider: "pg" })`. `nextCookies()` must stay the **last** plugin so cookies can be set from server actions.
- **Auth HTTP** (`src/app/api/auth/[...all]/route.ts`): catch-all exposing `auth` as `GET`/`POST` via `toNextJsHandler`; all Better Auth endpoints live under `/api/auth/*`.
- **Auth client** (`src/lib/auth-client.ts`): `createAuthClient()` from `better-auth/react`, for client components.
- **Checkout** (`src/app/events/[slug]/checkout/`): `?race=<id>&qty=<n>` page plus `checkoutAction`. `createOrder` (`src/db/queries/registrations.ts`) reserves `races.spots_left` and inserts the order + participants in one transaction; free orders are `paid` immediately, paid ones redirect to the HitPay payment request `url` (`src/lib/hitpay.ts`, `reference_number` = order id). Spots return to the race when an order is closed (`failed`/`expired`/`canceled`); pending orders older than 35 min are expired at the start of each checkout.
- **Payment confirmation**: `src/app/api/webhooks/hitpay/route.ts` verifies the signature (JSON `Hitpay-Signature` header, or the legacy form `hmac` field) and calls `applyPaymentStatus`. `/orders/[id]` (and the dashboard's "Re-check payment") also poll HitPay through `reconcileOrder` while an order is pending, since the redirect can beat the webhook and webhooks can't reach localhost. Both paths are idempotent.
- **Organizer dashboard** (`src/app/dashboard/`): access comes from `user.role` (`"participant" | "organizer" | "admin"`, a Better Auth `additionalField` with `input: false`, mirrored on the client via `inferAdditionalFields` in `auth-client.ts`) plus `event_organizers` (event to user). Organizers create events (becoming linked to them) and manage the events they're linked to; admins manage every event and are the only ones who can feature. Users become organizers by signing up at `/sign-up?as=organizer` (also the "Create event" link), via "Become an organizer" on `/account`, or by being added to an event; all go through `promoteToOrganizer`, which never demotes an admin. Pages and every server action check access through `requireOrganizer()` / `requireEventManager(slug)` in `src/lib/session.ts`, which 404 rather than 403. Queries live in `src/db/queries/{organizers,dashboard}.ts`.
- **Payouts** (`src/db/queries/payouts.ts`, `src/lib/payouts.ts`, `/dashboard/payouts`): registrations are paid into the platform's HitPay account; an admin pays organizers afterwards **by hand in GCash**. Each organizer has one `payout_accounts` row (GCash account name + full number, normalized to `09XXXXXXXXX` by `normalizeGcashNumber`; the `PayoutAccount` UI type and labels are masked to the last 4, the full number only goes to its owner and the admin release page). Each order snapshots `commission` at checkout from `events.commission_bps` (admin-only; null = `PLATFORM_COMMISSION_PERCENT`, default 5). Balance = paid orders' total − commission − payouts with status `paid`. After the event date the admin sends the balance in GCash, then records it on `/dashboard/payouts/release` with the GCash reference number: `recordPayout` locks the event row and inserts a `paid` payout; "Undo" (`cancelPayout`) sets it `canceled` so the balance is owed again. (`processing`/`failed` statuses are unused leftovers from HitPay Transfers.)
- **Drafts**: events have `is_published`; every public query in `src/db/queries/events.ts` filters on it, so drafts never reach the storefront or checkout.
- **Race capacity isn't stored**: it's `spots_left` plus the spots held by paid and pending orders. Saving a capacity rewrites `spots_left` under a row lock. Races and events with any orders can't be deleted, because the FK cascade would delete the orders too.

- **Theming**: colors are CSS variables in `src/app/globals.css` written as `light-dark(light, dark)` and exposed to Tailwind via `@theme inline` (`bg-surface`, `text-ink`, `border-line`, …); use them rather than raw colors. `data-theme="light"|"dark"` on `<html>` picks the side via `color-scheme`: an inline script in `src/app/layout.tsx` sets it before paint from `localStorage.theme` (else the OS), and `ThemeToggle` (`src/components/theme-toggle.tsx`, in the header) flips and saves it. A `dark:` variant follows the same attribute.

## Database conventions

- **Data access**: all queries live in `src/db/queries/*.ts`, which start with `import "server-only"`. Server components call them directly; don't add API routes for reads. Wrap lookups used by both `generateMetadata` and the page in React `cache()`.
- **Client boundary**: queries map DB rows to plain UI types (`RunEvent`, `Race` in `src/lib/events.ts`) before data reaches components. `src/lib/*` is imported by client components, so it must never import `@/db` or `drizzle-orm`.
- **Enums**: define values once as an `as const` tuple in `src/lib/` (e.g. `EVENT_CATEGORIES`) and pass it to `pgEnum`, so client code gets the list without pulling in pg-core.
- **Schema imports**: files in `src/db/schema/` use relative imports, because drizzle-kit doesn't resolve the `@/` alias.
- **Column choices**: `uuid` PKs with `defaultRandom()`; `timestamptz` for dates; money as `integer` whole pesos (0 = free); child tables FK with `onDelete: "cascade"`; ordered lists read as a whole go in `text[]` columns, not child tables; `numeric` needs `mode: "number"`; enforce invariants with `check()` constraints.
- **Derived values aren't stored**: compute things like `priceFrom` (cheapest race) in the query mapper.
- **Migrations**: edit the schema, `npm run db:generate`, review the SQL in `./drizzle`, then `npm run db:migrate`. Commit `./drizzle`. Use `db:push` only for throwaway prototyping.
- **Seeding**: `src/db/seed.ts` must stay re-runnable (it replaces rows by slug inside a transaction) and close the pool with `db.$client.end()`.
- **Rendering**: DB-backed pages use `export const revalidate = 60` (Cache Components is off). `next build` needs a reachable `DATABASE_URL`.
- **Drizzle gotcha**: don't put `as const` on relational-query `with`/`orderBy` config objects; the readonly arrays fail to typecheck.

## Next.js version notes

This Next.js version differs from older training data; check `node_modules/next/dist/docs/` (`01-app/` for App Router) before writing routing, data-fetching, or config code. For example, layouts/pages use the generated global type helpers such as `LayoutProps<"/">` instead of hand-written prop types.
