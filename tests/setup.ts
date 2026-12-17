import { sql } from "drizzle-orm";
import { afterAll, beforeEach, inject, vi } from "vitest";

import { signOut } from "./helpers/auth";
import { hitpay } from "./helpers/hitpay";

// Global mocks for every test file. See the Testing section in CLAUDE.md.

type TestDb = {
  execute(query: unknown): Promise<unknown>;
  $client: { close(): Promise<void> };
};
const state = globalThis as { testDb?: TestDb };

// An in-memory Postgres per test file, loaded from the snapshot of the real
// ./drizzle migrations made by tests/global-setup.ts. Created only when
// something imports @/db, so pure unit tests stay fast.
vi.mock("@/db", async () => {
  const { readFileSync } = await import("node:fs");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const schema = await import("@/db/schema");
  const snapshot = new Blob([readFileSync(inject("pgSnapshot"))]);
  const db = drizzle({ client: new PGlite({ loadDataDir: snapshot }), schema });
  state.testDb = db as unknown as TestDb;
  return { db };
});
vi.mock("@/lib/auth", () => import("./helpers/auth"));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("next/navigation", () => import("./helpers/navigation"));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));

const TABLES = [
  "payouts",
  "payout_accounts",
  "event_organizers",
  "participants",
  "orders",
  "races",
  "events",
  "verification",
  "account",
  "session",
  "user",
];

beforeEach(async () => {
  await state.testDb?.execute(
    sql.raw(`truncate ${TABLES.map((t) => `"${t}"`).join(", ")} cascade`),
  );
  signOut();
  hitpay.reset();
  vi.stubGlobal("fetch", hitpay.fetch);
  // Expected failures are logged by the app; keep test output readable.
  // Tests that care assert on these spies.
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterAll(async () => {
  await state.testDb?.$client.close();
});
