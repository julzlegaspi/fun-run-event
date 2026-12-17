import { describe, expect, it } from "vitest";

import { POST } from "@/app/api/webhooks/hitpay/route";
import { db } from "@/db";
import { payouts } from "@/db/schema";

import {
  allPayouts,
  createEvent,
  createUser,
  getOrder,
  getRace,
  insertOrder,
} from "../helpers/factories";
import { signForm, signJson } from "../helpers/hitpay";

async function pendingOrder() {
  const buyer = await createUser();
  const { event, race } = await createEvent({ races: [{ price: 1500, spotsLeft: 10 }] });
  const order = await insertOrder({
    userId: buyer.id,
    eventId: event.id,
    raceId: race.id,
    status: "pending",
    paymentRequestId: "pr_1",
  });
  return { order, race, event };
}

function jsonWebhook(body: object, init: { signature?: string; object?: string } = {}) {
  const raw = JSON.stringify(body);
  return new Request("https://fun.test/api/webhooks/hitpay", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "hitpay-signature": init.signature ?? signJson(raw),
      "hitpay-event-object": init.object ?? "payment_request",
    },
    body: raw,
  });
}

function formWebhook(body: string) {
  return new Request("https://fun.test/api/webhooks/hitpay", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

function completed(orderId: string, overrides: object = {}) {
  return {
    id: "pr_1",
    status: "completed",
    amount: "1500.00",
    reference_number: orderId,
    payments: [{ id: "pay_1", status: "succeeded" }],
    ...overrides,
  };
}

describe("JSON webhooks", () => {
  it("marks the order paid", async () => {
    const { order } = await pendingOrder();
    const res = await POST(jsonWebhook(completed(order.id)));
    expect(res.status).toBe(200);
    expect(await getOrder(order.id)).toMatchObject({ status: "paid", hitpayPaymentId: "pay_1" });
  });

  it("is safe to replay", async () => {
    const { order, race } = await pendingOrder();
    await POST(jsonWebhook(completed(order.id)));
    const paidAt = (await getOrder(order.id)).paidAt;
    await POST(jsonWebhook(completed(order.id)));
    expect((await getOrder(order.id)).paidAt).toEqual(paidAt);
    expect((await getRace(race.id)).spotsLeft).toBe(10);
  });

  it("accepts amounts with thousands separators", async () => {
    const buyer = await createUser();
    const { event, race } = await createEvent({ races: [{ price: 1900 }] });
    const order = await insertOrder({
      userId: buyer.id, eventId: event.id, raceId: race.id, unitPrice: 1900,
      status: "pending", paymentRequestId: "pr_1",
    });
    await POST(jsonWebhook(completed(order.id, { amount: "1,900.00" })));
    expect((await getOrder(order.id)).status).toBe("paid");
  });

  it("rejects a bad or missing signature", async () => {
    const { order } = await pendingOrder();
    expect((await POST(jsonWebhook(completed(order.id), { signature: "nope" }))).status).toBe(401);

    const unsigned = new Request("https://fun.test/api/webhooks/hitpay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(completed(order.id)),
    });
    expect((await POST(unsigned)).status).toBe(401);
    expect((await getOrder(order.id)).status).toBe("pending");
  });

  it("rejects malformed JSON with a valid signature", async () => {
    const raw = "{not json";
    const res = await POST(
      new Request("https://fun.test/api/webhooks/hitpay", {
        method: "POST",
        headers: { "content-type": "application/json", "hitpay-signature": signJson(raw) },
        body: raw,
      }),
    );
    expect(res.status).toBe(400);
  });

  it("ignores a completed payment for the wrong amount", async () => {
    const { order } = await pendingOrder();
    const res = await POST(jsonWebhook(completed(order.id, { amount: "15.00" })));
    expect(res.status).toBe(200);
    expect((await getOrder(order.id)).status).toBe("pending");
  });

  it("ignores a payment request that isn't the order's", async () => {
    const { order } = await pendingOrder();
    await POST(jsonWebhook(completed(order.id, { id: "pr_other" })));
    expect((await getOrder(order.id)).status).toBe("pending");
  });

  it("acknowledges unknown orders, statuses and event objects", async () => {
    const { order } = await pendingOrder();
    for (const req of [
      jsonWebhook(completed(crypto.randomUUID())),
      jsonWebhook(completed("not-a-uuid")),
      jsonWebhook(completed(order.id, { status: "refunded" })),
      jsonWebhook(completed(order.id), { object: "charge" }),
    ]) {
      expect((await POST(req)).status).toBe(200);
    }
    expect((await getOrder(order.id)).status).toBe("pending");
  });

  it("releases spots when the payment fails", async () => {
    const { order, race } = await pendingOrder();
    await POST(jsonWebhook(completed(order.id, { status: "failed" })));
    expect((await getOrder(order.id)).status).toBe("failed");
    expect((await getRace(race.id)).spotsLeft).toBe(11);
  });
});

describe("form webhooks (legacy hmac field)", () => {
  const fields = (orderId: string) => ({
    payment_id: "pay_7",
    payment_request_id: "pr_1",
    reference_number: orderId,
    status: "completed",
    amount: "1500.00",
    currency: "PHP",
  });

  it("marks the order paid", async () => {
    const { order } = await pendingOrder();
    const res = await POST(formWebhook(signForm(fields(order.id))));
    expect(res.status).toBe(200);
    expect(await getOrder(order.id)).toMatchObject({ status: "paid", hitpayPaymentId: "pay_7" });
  });

  it("rejects tampered fields", async () => {
    const { order } = await pendingOrder();
    const body = signForm(fields(order.id)).replace("1500.00", "1.00");
    expect((await POST(formWebhook(body))).status).toBe(401);
    expect((await POST(formWebhook(new URLSearchParams(fields(order.id)).toString()))).status).toBe(401);
    expect((await getOrder(order.id)).status).toBe("pending");
  });
});

describe("other webhook objects", () => {
  it("acknowledges transfer events without touching payouts", async () => {
    const admin = await createUser({ role: "admin" });
    const { event } = await createEvent();
    await db.insert(payouts).values({
      eventId: event.id,
      accountLabel: "Ana Santos · GCash ••4567",
      gross: 1000,
      commission: 50,
      amount: 950,
      status: "paid",
      createdBy: admin.id,
    });

    const res = await POST(jsonWebhook({ id: "tr_1", status: "failed" }, { object: "transfer" }));
    expect(res.status).toBe(200);
    expect((await allPayouts())[0].status).toBe("paid");
  });
});
