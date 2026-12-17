import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  cancelPayoutAction,
  releasePayoutAction,
  savePayoutAccountAction,
} from "@/app/dashboard/payouts/actions";
import { db } from "@/db";
import {
  cancelPayout,
  getEventBalances,
  getPayoutAccount,
  getPayoutHistory,
  recordPayout,
} from "@/db/queries/payouts";
import { payoutAccounts, payouts } from "@/db/schema";

import { signInAs } from "../helpers/auth";
import {
  allPayouts,
  createEvent,
  createPayoutAccount,
  createUser,
  days,
  formData,
  getEventRow,
  insertOrder,
  linkOrganizer,
} from "../helpers/factories";
import { hitpay } from "../helpers/hitpay";
import { expectNotFound } from "../helpers/navigation";

// An ended event with ₱3,000 paid (₱150 commission), one pending and one
// expired order, and a GCash account.
async function endedEvent(input: { startsAt?: Date; account?: boolean } = {}) {
  const admin = await createUser({ role: "admin" });
  const owner = await createUser({ role: "organizer" });
  const account = input.account === false ? undefined : await createPayoutAccount(owner.id);
  const { event, race } = await createEvent({
    title: "Past Run",
    startsAt: input.startsAt ?? new Date(Date.now() - days(2)),
    payoutAccountId: account?.id,
  });
  await linkOrganizer(event.id, owner.id);
  const buyer = await createUser();
  for (const status of ["paid", "paid", "pending", "expired"] as const) {
    await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, status, commission: 75 });
  }
  return { admin, owner, account, event, race, buyer };
}

describe("getEventBalances", () => {
  it("counts paid orders minus commission minus paid payouts", async () => {
    const { event, admin } = await endedEvent();
    const [before] = await getEventBalances([event.id]);
    expect(before).toMatchObject({
      gross: 3000, commission: 150, net: 2850, paidOut: 0, balance: 2850,
      ended: true, available: true, gcashNumber: "09171234567",
    });
    expect(before.payoutAccount).toMatchObject({ holderName: "Ana Santos", gcashLast4: "4567" });

    for (const [status, amount] of [["canceled", 2850], ["paid", 1000]] as const) {
      await db.insert(payouts).values({
        eventId: event.id, accountLabel: "x", gross: amount, commission: 0, amount, status, createdBy: admin.id,
      });
    }
    const [after] = await getEventBalances([event.id]);
    expect(after).toMatchObject({ paidOut: 1000, balance: 1850 });
    expect(await getEventBalances([])).toEqual([]);
  });

  it("isn't available before the event or without a GCash account", async () => {
    const { event: upcoming } = await endedEvent({ startsAt: new Date(Date.now() + days(2)) });
    const { event: noAccount } = await endedEvent({ account: false });
    const balances = await getEventBalances([upcoming.id, noAccount.id]);
    expect(balances.map((b) => b.available)).toEqual([false, false]);
  });
});

describe("recordPayout", () => {
  it("records the balance as paid with the GCash reference", async () => {
    const { event, admin } = await endedEvent();

    await recordPayout(event.id, admin.id, "1234 567 890");
    const [payout] = await allPayouts();
    expect(payout).toMatchObject({
      status: "paid", gross: 3000, commission: 150, amount: 2850, reference: "1234 567 890",
      accountLabel: "Ana Santos · GCash ••4567", createdBy: admin.id,
    });
    expect(payout.paidAt).toBeInstanceOf(Date);
    expect((await getEventBalances([event.id]))[0]).toMatchObject({ balance: 0, available: false });
    expect((await getPayoutHistory([event.id]))[0]).toMatchObject({ reference: "1234 567 890", status: "paid" });

    await expect(recordPayout(event.id, admin.id)).rejects.toThrow("Nothing left to pay out.");
    expect(hitpay.requests).toHaveLength(0);
  });

  it("records only once when two admins click at the same time", async () => {
    const { event, admin } = await endedEvent();
    const results = await Promise.allSettled([recordPayout(event.id, admin.id), recordPayout(event.id, admin.id)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await allPayouts()).toHaveLength(1);
  });

  it("pays out late orders with only their new commission", async () => {
    const { event, admin, race, buyer } = await endedEvent();
    await recordPayout(event.id, admin.id, "first");
    await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, unitPrice: 1000, commission: 50 });

    await recordPayout(event.id, admin.id, "second");
    const second = (await allPayouts()).find((p) => p.reference === "second");
    expect(second).toMatchObject({ gross: 1000, commission: 50, amount: 950 });
  });

  it("refuses before the event, without an account, or for unknown events", async () => {
    const { event: upcoming, admin } = await endedEvent({ startsAt: new Date(Date.now() + days(1)) });
    await expect(recordPayout(upcoming.id, admin.id)).rejects.toThrow("Payouts open after the event.");
    const { event: noAccount } = await endedEvent({ account: false });
    await expect(recordPayout(noAccount.id, admin.id)).rejects.toThrow(/hasn't added a GCash account/);
    await expect(recordPayout(crypto.randomUUID(), admin.id)).rejects.toThrow("Event not found.");
    expect(await allPayouts()).toEqual([]);
  });
});

describe("cancelPayout", () => {
  it("undoes a paid payout so the balance is owed again", async () => {
    const { event, admin } = await endedEvent();
    await recordPayout(event.id, admin.id);
    const [payout] = await allPayouts();

    await cancelPayout(payout.id);
    expect((await allPayouts())[0].status).toBe("canceled");
    expect((await getEventBalances([event.id]))[0]).toMatchObject({ balance: 2850, available: true });

    await recordPayout(event.id, admin.id, "redo");
    expect((await allPayouts()).filter((p) => p.status === "paid")).toHaveLength(1);
  });

  it("only cancels paid payouts", async () => {
    const { event, admin } = await endedEvent();
    const [failed] = await db
      .insert(payouts)
      .values({
        eventId: event.id, accountLabel: "x", gross: 100, commission: 0, amount: 100, status: "failed", createdBy: admin.id,
      })
      .returning();
    await cancelPayout(failed.id);
    expect((await allPayouts())[0].status).toBe("failed");
  });
});

describe("payout actions", () => {
  it("only lets admins record or undo payouts", async () => {
    const { event, owner } = await endedEvent();
    signInAs(owner);
    await expectNotFound(releasePayoutAction({}, formData({ eventId: event.id })));
    await expectNotFound(cancelPayoutAction(formData({ payoutId: crypto.randomUUID() })));
    expect(await allPayouts()).toEqual([]);
  });

  it("returns PayoutErrors as form errors", async () => {
    const { event, admin } = await endedEvent({ startsAt: new Date(Date.now() + days(1)) });
    signInAs(admin);
    expect(await releasePayoutAction({}, formData({ eventId: event.id }))).toEqual({
      error: "Payouts open after the event.",
    });
  });

  it("records with a tidied reference, or none, and can be undone", async () => {
    const { event, admin } = await endedEvent();
    signInAs(admin);
    expect(
      await releasePayoutAction({}, formData({ eventId: event.id, reference: "<script>" })),
    ).toEqual({ error: "Enter the GCash reference number as shown on the receipt." });
    expect(await allPayouts()).toEqual([]);

    expect(
      await releasePayoutAction({}, formData({ eventId: event.id, reference: " 1234   567 " })),
    ).toEqual({ success: "Payout recorded." });
    const [payout] = await allPayouts();
    expect(payout.reference).toBe("1234 567");

    await cancelPayoutAction(formData({ payoutId: payout.id }));
    expect(await releasePayoutAction({}, formData({ eventId: event.id }))).toEqual({ success: "Payout recorded." });
    expect((await allPayouts()).find((p) => p.status === "paid")?.reference).toBeNull();
  });
});

describe("savePayoutAccountAction", () => {
  const valid = { holderName: "Ana Santos", gcashNumber: "+63 917 123 4567" };

  it("validates the name and number", async () => {
    signInAs(await createUser({ role: "organizer" }));
    const state = await savePayoutAccountAction({}, formData({ holderName: "", gcashNumber: "02 8123 4567" }));
    expect(Object.keys(state.fieldErrors!).sort()).toEqual(["gcashNumber", "holderName"]);
    expect(state.values).toEqual({ holderName: "", gcashNumber: "02 8123 4567" });
    expect(await db.select().from(payoutAccounts)).toEqual([]);
  });

  it("saves the normalized number and claims unassigned events", async () => {
    const owner = await createUser({ role: "organizer" });
    signInAs(owner);
    const { event } = await createEvent();
    await linkOrganizer(event.id, owner.id);
    const { event: notMine } = await createEvent();

    expect(await savePayoutAccountAction({}, formData(valid))).toEqual({ success: "GCash account saved." });
    const [account] = await db.select().from(payoutAccounts);
    expect(account).toMatchObject({ userId: owner.id, holderName: "Ana Santos", gcashNumber: "09171234567" });
    expect(await getPayoutAccount(owner.id)).toMatchObject({ gcashNumber: "09171234567", gcashLast4: "4567" });
    expect((await getEventRow(event.id)).payoutAccountId).toBe(account.id);
    expect((await getEventRow(notMine.id)).payoutAccountId).toBeNull();
    expect(hitpay.requests).toHaveLength(0);
  });

  it("replaces the account in place", async () => {
    const owner = await createUser({ role: "organizer" });
    signInAs(owner);
    const old = await createPayoutAccount(owner.id);

    await savePayoutAccountAction({}, formData({ holderName: "Ana S.", gcashNumber: "0998 765 4321" }));
    const rows = await db.select().from(payoutAccounts).where(eq(payoutAccounts.userId, owner.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: old.id, holderName: "Ana S.", gcashNumber: "09987654321" });
  });

  it("is for organizers only", async () => {
    signInAs(await createUser());
    await expectNotFound(savePayoutAccountAction({}, formData(valid)));
  });
});
