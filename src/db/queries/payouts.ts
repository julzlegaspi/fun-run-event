import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  eventOrganizers,
  events,
  orders,
  payoutAccounts,
  payouts,
} from "@/db/schema";
import {
  parsePercent,
  payoutAccountLabel,
  type EventBalance,
  type PayoutAccount,
  type PayoutRow,
} from "@/lib/payouts";

// Platform default from PLATFORM_COMMISSION_PERCENT (e.g. "5"), else 5%.
export function defaultCommissionBps() {
  const raw = process.env.PLATFORM_COMMISSION_PERCENT;
  const bps = raw ? parsePercent(raw.trim()) : undefined;
  if (raw && bps === undefined) {
    throw new Error(`PLATFORM_COMMISSION_PERCENT must be 0–50, got "${raw}"`);
  }
  return bps ?? 500;
}

function toPayoutAccount(row: typeof payoutAccounts.$inferSelect): PayoutAccount {
  return {
    id: row.id,
    holderName: row.holderName,
    gcashLast4: row.gcashNumber.slice(-4),
  };
}

// The organizer's own account, with the full number.
export async function getPayoutAccount(userId: string) {
  const row = await db.query.payoutAccounts.findFirst({
    where: eq(payoutAccounts.userId, userId),
  });
  return row ? { ...toPayoutAccount(row), gcashNumber: row.gcashNumber } : undefined;
}

// Payout accounts of these users, for the event form's picker.
export async function getPayoutAccounts(userIds: string[]) {
  if (!userIds.length) return [];
  const rows = await db.query.payoutAccounts.findMany({
    where: inArray(payoutAccounts.userId, userIds),
  });
  return rows.map(toPayoutAccount);
}

// Saves (or replaces) the organizer's GCash account. `gcashNumber` must
// already be normalized (09XXXXXXXXX).
export async function savePayoutAccount(
  userId: string,
  values: { holderName: string; gcashNumber: string },
) {
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(payoutAccounts)
      .where(eq(payoutAccounts.userId, userId))
      .for("update");
    if (existing) {
      // Same row, new details: events and payout history keep pointing at it.
      await tx
        .update(payoutAccounts)
        .set(values)
        .where(eq(payoutAccounts.id, existing.id));
      return;
    }
    await tx.insert(payoutAccounts).values({ ...values, userId });
  });
}

// Events this organizer is linked to that have no payout account yet start
// paying theirs.
export async function claimUnassignedEvents(userId: string) {
  await db.execute(sql`
    update ${events} e
    set payout_account_id = pa.id
    from ${payoutAccounts} pa, ${eventOrganizers} eo
    where pa.user_id = ${userId}
      and eo.user_id = ${userId}
      and eo.event_id = e.id
      and e.payout_account_id is null
  `);
}

// Payouts that count against the balance (not undone).
const counts = sql`${payouts.status} = 'paid'`;

// Takings and the unpaid balance for each event, soonest first.
export async function getEventBalances(eventIds?: string[]): Promise<EventBalance[]> {
  if (eventIds?.length === 0) return [];

  const sales = db
    .select({
      eventId: orders.eventId,
      gross: sql<number>`sum(${orders.total})::int`.as("gross"),
      commission: sql<number>`sum(${orders.commission})::int`.as("commission"),
    })
    .from(orders)
    .where(eq(orders.status, "paid"))
    .groupBy(orders.eventId)
    .as("sales");
  const sent = db
    .select({
      eventId: payouts.eventId,
      paidOut: sql<number>`coalesce(sum(${payouts.amount}) filter (where ${counts}), 0)::int`.as("paid_out"),
    })
    .from(payouts)
    .groupBy(payouts.eventId)
    .as("sent");

  const rows = await db
    .select({
      eventId: events.id,
      slug: events.slug,
      title: events.title,
      startsAt: events.startsAt,
      gross: sql<number>`coalesce(${sales.gross}, 0)`,
      commission: sql<number>`coalesce(${sales.commission}, 0)`,
      paidOut: sql<number>`coalesce(${sent.paidOut}, 0)`,
      account: payoutAccounts,
    })
    .from(events)
    .leftJoin(sales, eq(sales.eventId, events.id))
    .leftJoin(sent, eq(sent.eventId, events.id))
    .leftJoin(payoutAccounts, eq(payoutAccounts.id, events.payoutAccountId))
    .where(eventIds ? inArray(events.id, eventIds) : undefined)
    .orderBy(events.startsAt);

  const now = Date.now();
  return rows.map((row) => {
    const net = row.gross - row.commission;
    const balance = net - row.paidOut;
    const ended = row.startsAt.getTime() < now;
    return {
      eventId: row.eventId,
      slug: row.slug,
      title: row.title,
      startsAt: row.startsAt.toISOString(),
      gross: row.gross,
      commission: row.commission,
      net,
      paidOut: row.paidOut,
      balance,
      payoutAccount: row.account ? toPayoutAccount(row.account) : undefined,
      gcashNumber: row.account?.gcashNumber,
      ended,
      available: ended && Boolean(row.account) && balance >= 1,
    };
  });
}

export async function getPayoutHistory(eventIds?: string[]): Promise<PayoutRow[]> {
  if (eventIds?.length === 0) return [];
  const rows = await db.query.payouts.findMany({
    where: eventIds ? inArray(payouts.eventId, eventIds) : undefined,
    with: { event: { columns: { title: true } } },
    orderBy: [desc(payouts.createdAt)],
    limit: 100,
  });
  return rows.map((row) => ({
    id: row.id,
    eventTitle: row.event.title,
    amount: row.amount,
    status: row.status,
    account: row.accountLabel,
    reference: row.reference ?? undefined,
    createdAt: row.createdAt.toISOString(),
    paidAt: row.paidAt?.toISOString(),
  }));
}

export class PayoutError extends Error {}

// Record that an admin has sent an ended event's balance to the organizer's
// GCash. The event row lock makes concurrent clicks queue up; the second
// finds nothing left to pay.
export async function recordPayout(eventId: string, adminId: string, reference?: string) {
  await db.transaction(async (tx) => {
    const [event] = await tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.id, eventId))
      .for("update");
    if (!event) throw new PayoutError("Event not found.");

    const balance = await getEventBalanceTx(tx, eventId);
    if (!balance.ended) throw new PayoutError("Payouts open after the event.");
    if (balance.balance < 1) throw new PayoutError("Nothing left to pay out.");

    const [account] = await tx
      .select()
      .from(payoutAccounts)
      .innerJoin(events, eq(events.payoutAccountId, payoutAccounts.id))
      .where(eq(events.id, eventId));
    if (!account) throw new PayoutError("The organizer hasn't added a GCash account.");

    // Commission not yet covered by earlier payouts (late paid orders can
    // add to an event after its first payout).
    const commission = balance.commission - balance.commissionOut;
    await tx.insert(payouts).values({
      eventId,
      payoutAccountId: account.payout_accounts.id,
      accountLabel: payoutAccountLabel(toPayoutAccount(account.payout_accounts)),
      gross: balance.balance + commission,
      commission,
      amount: balance.balance,
      status: "paid",
      reference,
      paidAt: new Date(),
      createdBy: adminId,
    });
  });
}

// Undo a payout recorded by mistake; its amount is owed again.
export async function cancelPayout(payoutId: string) {
  await db
    .update(payouts)
    .set({ status: "canceled" })
    .where(and(eq(payouts.id, payoutId), eq(payouts.status, "paid")));
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Balance for one event inside a transaction (after its row is locked).
async function getEventBalanceTx(tx: Tx, eventId: string) {
  const [sales] = await tx
    .select({
      gross: sql<number>`coalesce(sum(${orders.total}), 0)::int`,
      commission: sql<number>`coalesce(sum(${orders.commission}), 0)::int`,
    })
    .from(orders)
    .where(and(eq(orders.eventId, eventId), eq(orders.status, "paid")));
  const [sent] = await tx
    .select({
      paidOut: sql<number>`coalesce(sum(${payouts.amount}) filter (where ${counts}), 0)::int`,
      commissionOut: sql<number>`coalesce(sum(${payouts.commission}) filter (where ${counts}), 0)::int`,
    })
    .from(payouts)
    .where(eq(payouts.eventId, eventId));
  const [event] = await tx
    .select({ startsAt: events.startsAt })
    .from(events)
    .where(eq(events.id, eventId));
  return {
    commission: sales.commission,
    commissionOut: sent.commissionOut,
    balance: sales.gross - sales.commission - sent.paidOut,
    ended: event.startsAt.getTime() < Date.now(),
  };
}
