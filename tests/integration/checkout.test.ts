import { describe, expect, it } from "vitest";

import { checkoutAction } from "@/app/events/[slug]/checkout/actions";
import type { Participant } from "@/lib/registrations";

import { signInAs } from "../helpers/auth";
import {
  allOrders,
  createEvent,
  createUser,
  days,
  formData,
  getOrder,
  getRace,
  runner,
  runnerFields,
} from "../helpers/factories";
import { hitpay, paymentRequest } from "../helpers/hitpay";
import { redirectOf } from "../helpers/navigation";

async function setup(race: { price?: number; spotsLeft?: number; minAge?: number } = {}) {
  const buyer = await createUser({ email: "buyer@example.com" });
  signInAs(buyer);
  const { event, race: row } = await createEvent({
    slug: "bgc-run",
    title: "BGC Run",
    startsAt: new Date("2030-06-15T22:00:00Z"),
    races: [{ name: "10K", distanceKm: 10, price: 1500, spotsLeft: 10, ...race }],
  });
  return { buyer, event, race: row };
}

function checkout(raceId: string, runners: Participant[], quantity = runners.length) {
  return checkoutAction(
    {},
    formData({ slug: "bgc-run", raceId, quantity: String(quantity), ...runnerFields(runners) }),
  );
}

describe("access and ticket", () => {
  it("sends signed-out visitors to sign in", async () => {
    const { race } = await setup();
    const { signOut } = await import("../helpers/auth");
    signOut();
    expect(await redirectOf(checkout(race.id, [runner()]))).toBe(
      "/sign-in?next=%2Fevents%2Fbgc-run",
    );
  });

  it("rejects unknown races and out-of-range quantities", async () => {
    const { race } = await setup();
    const unavailable = { error: "That ticket isn't available. Go back and pick again." };
    expect(await checkout(crypto.randomUUID(), [runner()])).toEqual(unavailable);
    expect(await checkout(race.id, [], 0)).toEqual(unavailable);
    expect(await checkout(race.id, [], 7)).toEqual(unavailable);
    expect(await checkout(race.id, [], 1.5)).toEqual(unavailable);
    expect(await allOrders()).toEqual([]);
  });

  it("can't check out a draft event", async () => {
    const { race } = await setup();
    const { db } = await import("@/db");
    const { events } = await import("@/db/schema");
    await db.update(events).set({ isPublished: false });
    expect((await checkout(race.id, [runner()])).error).toMatch(/isn't available/);
  });
});

describe("past events", () => {
  it("can't be registered for once the event has started", async () => {
    const { race } = await setup();
    const { db } = await import("@/db");
    const { events } = await import("@/db/schema");
    await db.update(events).set({ startsAt: new Date(Date.now() - 1000) });

    expect(await checkout(race.id, [runner()])).toEqual({
      error: "Registration for this event has closed.",
    });
    expect(await allOrders()).toEqual([]);
    expect(hitpay.requests).toHaveLength(0);
  });
});

describe("validation", () => {
  it("flags each bad field per runner and echoes the values back", async () => {
    const { race } = await setup();
    const state = await checkout(race.id, [
      runner(),
      runner({
        fullName: "",
        email: "nope",
        phone: "12",
        birthdate: "2999-01-01",
        gender: "Robot" as never,
        shirtSize: "XXXL" as never,
        emergencyName: "",
        emergencyPhone: "x",
      }),
    ]);

    expect(state.error).toBe("Check the highlighted fields.");
    expect(Object.keys(state.fieldErrors!).sort()).toEqual(
      [
        "r1_birthdate",
        "r1_email",
        "r1_emergencyName",
        "r1_emergencyPhone",
        "r1_fullName",
        "r1_gender",
        "r1_phone",
        "r1_shirtSize",
      ].sort(),
    );
    expect(state.values?.r0_fullName).toBe("Juan dela Cruz");
    expect(await allOrders()).toEqual([]);
  });

  // The race is at 06:00 on 16 June 2030 Manila time (22:00 UTC on the 15th).
  it("enforces the race's minimum age", async () => {
    const { race } = await setup({ minAge: 18 });
    const tooYoung = await checkout(race.id, [runner({ birthdate: "2012-06-17" })]);
    expect(tooYoung.fieldErrors?.r0_birthdate).toBe("Runners must be 18+ on race day.");

    hitpay.on("POST", "/v1/payment-requests", { body: paymentRequest() });
    await redirectOf(checkout(race.id, [runner({ birthdate: "2012-06-15" })]));
  });

  it("counts a birthday on the Manila race day", async () => {
    const { race } = await setup({ minAge: 18 });
    hitpay.on("POST", "/v1/payment-requests", { body: paymentRequest() });
    await redirectOf(checkout(race.id, [runner({ birthdate: "2012-06-16" })]));
  });
});

describe("capacity", () => {
  it("reports how many spots are left", async () => {
    const { race } = await setup({ spotsLeft: 1 });
    expect((await checkout(race.id, [runner(), runner()])).error).toBe(
      "Only 1 spot left in this race.",
    );
  });

  it("reports a sold-out race", async () => {
    const { race } = await setup({ spotsLeft: 0 });
    expect((await checkout(race.id, [runner()])).error).toBe("This race has just sold out.");
  });
});

describe("payment", () => {
  it("confirms free races without HitPay", async () => {
    const { race } = await setup({ price: 0 });
    const url = await redirectOf(checkout(race.id, [runner()]));
    const [order] = await allOrders();
    expect(url).toBe(`/orders/${order.id}`);
    expect(order.status).toBe("paid");
    expect(hitpay.requests).toHaveLength(0);
  });

  it("creates a HitPay payment request and redirects to it", async () => {
    const { race } = await setup();
    hitpay.on("POST", "/v1/payment-requests", {
      body: paymentRequest({ id: "pr_42", url: "https://hitpay.test/pay/pr_42" }),
    });

    const url = await redirectOf(checkout(race.id, [runner({ fullName: "Ana" }), runner()]));
    expect(url).toBe("https://hitpay.test/pay/pr_42");

    const [order] = await allOrders();
    expect(order).toMatchObject({ status: "pending", total: 3000, hitpayPaymentRequestId: "pr_42" });
    expect(hitpay.requests[0].body).toMatchObject({
      amount: "3000.00",
      reference_number: order.id,
      name: "Ana",
      email: "buyer@example.com",
      purpose: "BGC Run – 10K (10 km) × 2",
      redirect_url: `https://fun.test/orders/${order.id}`,
      webhook: "https://fun.test/api/webhooks/hitpay",
    });
    expect((await getRace(race.id)).spotsLeft).toBe(8);
  });

  it("fails the order and frees the spots when HitPay errors", async () => {
    const { race } = await setup();
    hitpay.on("POST", "/v1/payment-requests", { status: 500, body: {} });

    const state = await checkout(race.id, [runner()]);
    expect(state.error).toBe("We couldn't start the payment. Please try again in a moment.");
    const [order] = await allOrders();
    expect((await getOrder(order.id)).status).toBe("failed");
    expect((await getRace(race.id)).spotsLeft).toBe(10);
  });
});

it("expires stale orders as part of checkout", async () => {
  const { race } = await setup({ spotsLeft: 1 });
  hitpay.on("POST", "/v1/payment-requests", { body: paymentRequest() });
  await redirectOf(checkout(race.id, [runner()]));
  const { db } = await import("@/db");
  const { orders } = await import("@/db/schema");
  await db.update(orders).set({ createdAt: new Date(Date.now() - days(1)) });

  hitpay.on("POST", "/v1/payment-requests", { body: paymentRequest({ id: "pr_2" }) });
  await redirectOf(checkout(race.id, [runner()]));
  expect((await allOrders()).map((o) => o.status).sort()).toEqual(["expired", "pending"]);
});
