import { relations, sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// Relative imports: drizzle-kit loads this file without the `@/` path alias.
import { PAYOUT_STATUSES } from "../../lib/payouts";
import { user } from "./auth";
import { events } from "./events";

export const payoutStatus = pgEnum("payout_status", PAYOUT_STATUSES);

// An organizer's GCash account. The full number is kept: an admin sends the
// money to it by hand.
export const payoutAccounts = pgTable(
  "payout_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: "cascade" }),
    holderName: text("holder_name").notNull(),
    gcashNumber: text("gcash_number").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      "payout_accounts_gcash_number_check",
      sql`${table.gcashNumber} ~ '^09[0-9]{9}$'`,
    ),
  ],
);

// One GCash transfer of an event's takings, sent by an admin and recorded
// here. Amounts are whole PHP and fixed when it's recorded.
export const payouts = pgTable(
  "payouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    // Null once the organizer replaces the account; the label keeps history.
    payoutAccountId: uuid("payout_account_id").references(
      () => payoutAccounts.id,
      { onDelete: "set null" },
    ),
    accountLabel: text("account_label").notNull(),
    gross: integer("gross").notNull(),
    commission: integer("commission").notNull(),
    amount: integer("amount").notNull(),
    // Recorded as paid; an admin undoing a mistake sets canceled.
    // (processing/failed are left over from HitPay Transfers.)
    status: payoutStatus("status").notNull().default("paid"),
    reference: text("reference"), // GCash reference number
    failureReason: text("failure_reason"),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("payouts_event_id_idx").on(table.eventId),
    check("payouts_amount_check", sql`${table.amount} >= 1`),
    check(
      "payouts_net_check",
      sql`${table.amount} = ${table.gross} - ${table.commission}`,
    ),
  ],
);

export const payoutAccountsRelations = relations(payoutAccounts, ({ one }) => ({
  user: one(user, { fields: [payoutAccounts.userId], references: [user.id] }),
}));

export const payoutsRelations = relations(payouts, ({ one }) => ({
  event: one(events, { fields: [payouts.eventId], references: [events.id] }),
  payoutAccount: one(payoutAccounts, {
    fields: [payouts.payoutAccountId],
    references: [payoutAccounts.id],
  }),
}));
