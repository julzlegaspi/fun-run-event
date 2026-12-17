import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { db } from "@/db";
import {
  applyPaymentStatus,
  closeOrder,
  createOrder,
  getOrderForUser,
  getOrderPayment,
  getOrdersForUser,
  markOrderPaid,
  reconcileOrder,
} from "@/db/queries/registrations";
import { participants } from "@/db/schema";

import {
  createEvent,
  createUser,
  getOrder,
  getRace,
  insertOrder,
  runner,
} from "../helpers/factories";
import { hitpay, paymentRequest } from "../helpers/hitpay";

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

async function setup(race: { price?: number; spotsLeft?: number } = {}, commissionBps?: number) {
  const buyer = await createUser();
  const { event, race: row } = await createEvent({
    commissionBps,
    races: [{ price: 1500, spotsLeft: 10, ...race }],
  });
  return { buyer, event, race: row };
}

describe("createOrder", () => {
  it("reserves spots and stores the runners in form order", async () => {
    const { buyer, event, race } = await setup();
    const order = await createOrder({
      userId: buyer.id,
      eventId: event.id,
      raceId: race.id,
      participants: [runner({ fullName: "First" }), runner({ fullName: "Second" })],
    });

    expect(order?.total).toBe(3000);
    expect((await getRace(race.id)).spotsLeft).toBe(8);
    const row = await getOrder(order!.id);
    expect(row).toMatchObject({ status: "pending", quantity: 2, unitPrice: 1500, paidAt: null });
    const runners = await db
      .select()
      .from(participants)
      .where(eq(participants.orderId, order!.id))
      .orderBy(participants.position);
    expect(runners.map((r) => [r.position, r.fullName])).toEqual([
      [1, "First"],
      [2, "Second"],
    ]);
  });

  it("refuses when there aren't enough spots, leaving the race untouched", async () => {
    const { buyer, event, race } = await setup({ spotsLeft: 1 });
    const order = await createOrder({
      userId: buyer.id,
      eventId: event.id,
      raceId: race.id,
      participants: [runner(), runner()],
    });
    expect(order).toBeUndefined();
    expect((await getRace(race.id)).spotsLeft).toBe(1);
  });

  it("refuses a race from another event", async () => {
    const { buyer, event } = await setup();
    const { race: foreign } = await createEvent();
    expect(
      await createOrder({ userId: buyer.id, eventId: event.id, raceId: foreign.id, participants: [runner()] }),
    ).toBeUndefined();
    expect((await getRace(foreign.id)).spotsLeft).toBe(100);
  });

  it("confirms free races immediately", async () => {
    const { buyer, event, race } = await setup({ price: 0 });
    const order = await createOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, participants: [runner()] });
    const row = await getOrder(order!.id);
    expect(row.status).toBe("paid");
    expect(row.paidAt).toBeInstanceOf(Date);
    expect(row.commission).toBe(0);
  });

  it("snapshots the event's commission rate", async () => {
    const { buyer, event, race } = await setup({}, 1000); // 10%
    const order = await createOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, participants: [runner()] });
    expect((await getOrder(order!.id)).commission).toBe(150);
  });

  it("falls back to PLATFORM_COMMISSION_PERCENT, then 5%", async () => {
    const { buyer, event, race } = await setup();
    const one = await createOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, participants: [runner()] });
    expect((await getOrder(one!.id)).commission).toBe(75);

    vi.stubEnv("PLATFORM_COMMISSION_PERCENT", "2.5");
    const two = await createOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, participants: [runner()] });
    expect((await getOrder(two!.id)).commission).toBe(38); // 37.5 rounds up

    vi.stubEnv("PLATFORM_COMMISSION_PERCENT", "80");
    await expect(
      createOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, participants: [runner()] }),
    ).rejects.toThrow(/PLATFORM_COMMISSION_PERCENT/);
  });

  it("expires abandoned checkouts first and puts their spots back", async () => {
    const { buyer, event, race } = await setup({ spotsLeft: 0 });
    const stale = await insertOrder({
      userId: buyer.id, eventId: event.id, raceId: race.id,
      quantity: 2, status: "pending", createdAt: minutesAgo(40),
    });
    const fresh = await insertOrder({
      userId: buyer.id, eventId: event.id, raceId: race.id,
      quantity: 1, status: "pending", createdAt: minutesAgo(10),
    });

    const order = await createOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, participants: [runner()] });
    expect(order).toBeDefined();
    expect((await getOrder(stale.id)).status).toBe("expired");
    expect((await getOrder(fresh.id)).status).toBe("pending");
    expect((await getRace(race.id)).spotsLeft).toBe(1); // 0 + 2 released - 1 taken
  });
});

describe("markOrderPaid", () => {
  it("is idempotent", async () => {
    const { buyer, event, race } = await setup();
    const order = await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, status: "pending" });

    await markOrderPaid(order.id, "pay_1");
    const first = await getOrder(order.id);
    await markOrderPaid(order.id, "pay_2");
    const second = await getOrder(order.id);

    expect(first.status).toBe("paid");
    expect(first.hitpayPaymentId).toBe("pay_1");
    expect(second.paidAt).toEqual(first.paidAt);
    expect(second.hitpayPaymentId).toBe("pay_1");
    expect((await getRace(race.id)).spotsLeft).toBe(10);
  });

  it("takes spots back when an expired order is paid late", async () => {
    const { buyer, event, race } = await setup({ spotsLeft: 5 });
    const order = await insertOrder({
      userId: buyer.id, eventId: event.id, raceId: race.id, quantity: 2, status: "expired",
    });
    await markOrderPaid(order.id);
    expect((await getOrder(order.id)).status).toBe("paid");
    expect((await getRace(race.id)).spotsLeft).toBe(3);
  });

  it("still honours a late payment when the race has sold out", async () => {
    const { buyer, event, race } = await setup({ spotsLeft: 0 });
    const order = await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, status: "expired" });
    await markOrderPaid(order.id);
    expect((await getOrder(order.id)).status).toBe("paid");
    expect((await getRace(race.id)).spotsLeft).toBe(0);
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/sold out/));
  });
});

describe("closeOrder", () => {
  it("releases a pending order's spots once", async () => {
    const { buyer, event, race } = await setup({ spotsLeft: 3 });
    const order = await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, quantity: 2, status: "pending" });

    await closeOrder(order.id, "canceled");
    await closeOrder(order.id, "failed");
    expect((await getOrder(order.id)).status).toBe("canceled");
    expect((await getRace(race.id)).spotsLeft).toBe(5);
  });

  it("never touches a paid order", async () => {
    const { buyer, event, race } = await setup({ spotsLeft: 3 });
    const order = await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id });
    await applyPaymentStatus(order.id, "failed");
    expect((await getOrder(order.id)).status).toBe("paid");
    expect((await getRace(race.id)).spotsLeft).toBe(3);
  });

  it("ignores pending statuses", async () => {
    const { buyer, event, race } = await setup();
    const order = await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, status: "pending" });
    await applyPaymentStatus(order.id, "pending");
    expect((await getOrder(order.id)).status).toBe("pending");
  });
});

describe("reconcileOrder", () => {
  async function pendingOrder() {
    const { buyer, event, race } = await setup();
    const order = await insertOrder({
      userId: buyer.id, eventId: event.id, raceId: race.id, status: "pending", paymentRequestId: "pr_1",
    });
    return { order, race };
  }

  it("marks the order paid when HitPay says completed", async () => {
    const { order } = await pendingOrder();
    hitpay.on("GET", "/v1/payment-requests/pr_1", {
      body: paymentRequest({ status: "completed", payments: [{ id: "pay_9", status: "succeeded", amount: "1500.00" }] }),
    });
    await reconcileOrder(order.id);
    expect(await getOrder(order.id)).toMatchObject({ status: "paid", hitpayPaymentId: "pay_9" });
  });

  it("closes the order when HitPay says expired", async () => {
    const { order, race } = await pendingOrder();
    hitpay.on("GET", "/v1/payment-requests/pr_1", { body: paymentRequest({ status: "expired" }) });
    await reconcileOrder(order.id);
    expect((await getOrder(order.id)).status).toBe("expired");
    expect((await getRace(race.id)).spotsLeft).toBe(11);
  });

  it("ignores a completed payment for the wrong amount", async () => {
    const { order } = await pendingOrder();
    hitpay.on("GET", "/v1/payment-requests/pr_1", { body: paymentRequest({ status: "completed", amount: "1.00" }) });
    await reconcileOrder(order.id);
    expect((await getOrder(order.id)).status).toBe("pending");
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/amount mismatch/));
  });

  it("survives HitPay being down", async () => {
    const { order } = await pendingOrder();
    hitpay.on("GET", "/v1/payment-requests/pr_1", { status: 503 });
    await expect(reconcileOrder(order.id)).resolves.toBeUndefined();
    expect((await getOrder(order.id)).status).toBe("pending");
  });

  it("doesn't call HitPay for settled or unknown orders", async () => {
    const { buyer, event, race } = await setup();
    const paid = await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, paymentRequestId: "pr_2" });
    await reconcileOrder(paid.id);
    await reconcileOrder("not-a-uuid");
    await reconcileOrder(crypto.randomUUID());
    expect(hitpay.requests).toHaveLength(0);
  });
});

describe("reads", () => {
  it("only shows a runner their own orders, without abandoned ones", async () => {
    const { buyer, event, race } = await setup();
    const other = await createUser();
    const paid = await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id });
    await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, status: "expired" });

    expect((await getOrderForUser(paid.id, buyer.id))?.id).toBe(paid.id);
    expect(await getOrderForUser(paid.id, other.id)).toBeUndefined();
    expect(await getOrderForUser("bad-id", buyer.id)).toBeUndefined();
    expect((await getOrdersForUser(buyer.id)).map((o) => o.id)).toEqual([paid.id]);
    expect(await getOrderPayment("bad-id")).toBeUndefined();
  });
});
