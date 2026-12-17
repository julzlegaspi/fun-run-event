import { describe, expect, it } from "vitest";

import { toRunEvent, type EventRow } from "@/db/queries/events";
import { isOrderId, toOrder, type OrderRow } from "@/db/queries/registrations";

const startsAt = new Date("2026-11-01T22:00:00.000Z");

function eventRow(races: Partial<EventRow["races"][number]>[]): EventRow {
  return {
    id: "e1",
    slug: "bgc-10k",
    title: "BGC 10K",
    category: "10K",
    distanceLabel: "10 km",
    startsAt,
    venue: "BGC",
    area: "Taguig",
    address: "BGC",
    imageUrl: "https://images.unsplash.com/photo-x",
    imageAlt: "Runners",
    status: null,
    organizer: "Run Club",
    about: ["About"],
    included: ["Shirt"],
    isFeatured: false,
    isPublished: true,
    payoutAccountId: null,
    commissionBps: null,
    createdAt: startsAt,
    updatedAt: startsAt,
    races: races.map((r, i) => ({
      id: `r${i}`,
      eventId: "e1",
      name: `Race ${i}`,
      distanceKm: 5,
      price: 1000,
      startTime: "06:30:00",
      cutoff: "1 hour",
      minAge: 0,
      spotsLeft: 10,
      ...r,
    })),
  };
}

describe("toRunEvent", () => {
  it("derives priceFrom from the cheapest race and trims times", () => {
    const event = toRunEvent(eventRow([{ price: 1500 }, { price: 800 }]));
    expect(event.priceFrom).toBe(800);
    expect(event.races[0].startTime).toBe("06:30");
    expect(event.startsAt).toBe("2026-11-01T22:00:00.000Z");
    expect(event.image).toEqual({ src: "https://images.unsplash.com/photo-x", alt: "Runners" });
    expect(event.status).toBeUndefined();
    expect(event).not.toHaveProperty("id");
  });

  it("is free with no races", () => {
    expect(toRunEvent(eventRow([])).priceFrom).toBe(0);
  });
});

describe("toOrder", () => {
  it("maps a row with details to the UI shape", () => {
    const row = eventRow([{}]);
    const order = toOrder({
      id: "o1",
      userId: "u1",
      eventId: "e1",
      raceId: "r0",
      quantity: 1,
      unitPrice: 1000,
      total: 1000,
      commission: 50,
      status: "paid",
      hitpayPaymentRequestId: "pr_1",
      hitpayPaymentId: "pay_1",
      paidAt: startsAt,
      createdAt: startsAt,
      updatedAt: startsAt,
      event: row,
      race: row.races[0],
      participants: [
        {
          id: "p1",
          orderId: "o1",
          position: 1,
          fullName: "Ana",
          email: "ana@example.com",
          phone: "0917",
          birthdate: "1990-01-01",
          gender: "Female",
          shirtSize: "S",
          emergencyName: "Ben",
          emergencyPhone: "0918",
        },
      ],
    } satisfies OrderRow);

    expect(order).toMatchObject({
      id: "o1",
      status: "paid",
      total: 1000,
      paidAt: "2026-11-01T22:00:00.000Z",
      event: { slug: "bgc-10k", title: "BGC 10K" },
      race: { id: "r0", name: "Race 0", km: 5 },
    });
    // Never leak payment ids or the commission to the runner's page.
    expect(order).not.toHaveProperty("commission");
    expect(order).not.toHaveProperty("hitpayPaymentId");
    expect(order.participants[0]).not.toHaveProperty("orderId");
  });
});

describe("isOrderId", () => {
  it("accepts only uuids", () => {
    expect(isOrderId("3f2b8c4e-1d2a-4b6c-9e8f-0a1b2c3d4e5f")).toBe(true);
    expect(isOrderId("not-a-uuid")).toBe(false);
    expect(isOrderId("3f2b8c4e-1d2a-4b6c-9e8f-0a1b2c3d4e5f'; drop")).toBe(false);
    expect(isOrderId(undefined)).toBe(false);
  });
});
