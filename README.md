# Fun Run

Fun run registration app: runners find events and register through HitPay checkout; organisers manage events, registrations and payouts from a dashboard.

## Stack

- [Next.js](https://nextjs.org) (App Router, TypeScript, `src/` dir)
- [Tailwind CSS v4](https://tailwindcss.com)
- [Better Auth](https://better-auth.com): email and password enabled
- [Drizzle ORM](https://orm.drizzle.team) + drizzle-kit
- [Neon](https://neon.tech) serverless Postgres (WebSocket `Pool` driver)

## Getting started

```bash
npm install
cp .env.example .env   # then fill in DATABASE_URL and BETTER_AUTH_SECRET
npm run dev
```

Use `.env` rather than `.env.local`, because `drizzle.config.ts` loads env via `dotenv/config`.

### Setting up the database

1. Apply the migrations: `npm run db:migrate`
2. Sign up in the app, then make yourself an admin: `npm run user:role -- <email> admin`
3. Create events from `/dashboard`

After changing the schema, run `npm run db:generate` and review the SQL before migrating.

## Project structure

```
src/
  app/           Pages, server actions and route handlers
  components/    UI, grouped by feature
  db/
    schema/      Drizzle tables
    queries/     All database access
  lib/           Shared helpers, auth, HitPay and email
drizzle/         SQL migrations
tests/           Vitest unit and integration tests
```

## Scripts

| Script | Purpose |
| --- | --- |
| `dev` / `build` / `start` | Next.js |
| `lint` / `typecheck` | ESLint / `tsc --noEmit` |
| `auth:generate` | Generate the Better Auth Drizzle schema |
| `db:generate` / `db:migrate` / `db:push` / `db:studio` | drizzle-kit |
