import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "@/db";
import {
  eventOrganizers,
  events,
  orders,
  participants,
  payoutAccounts,
  payouts,
  races,
  user,
} from "@/db/schema";
import type { UserRole } from "@/lib/dashboard";
import {
  runnerField,
  type OrderStatus,
  type Participant,
} from "@/lib/registrations";

// Rows for integration tests, with sensible defaults. Everything is inserted
// directly so tests control exactly what's in the database.

const DAY = 24 * 60 * 60 * 1000;
export const days = (count: number) => count * DAY;

let n = 0;
const next = () => ++n;

export async function createUser(
  input: { role?: UserRole; email?: string; name?: string } = {},
) {
  const i = next();
  const [row] = await db
    .insert(user)
    .values({
      id: randomUUID(),
      name: input.name ?? `User ${i}`,
      email: input.email ?? `user${i}@example.com`,
      role: input.role ?? "participant",
    })
    .returning();
  return row;
}

type RaceInput = Partial<typeof races.$inferInsert>;

export async function createEvent(
  input: Partial<typeof events.$inferInsert> & { races?: RaceInput[] } = {},
) {
  const i = next();
  const { races: raceInputs = [{}], ...overrides } = input;
  const [event] = await db
    .insert(events)
    .values({
      slug: `event-${i}`,
      title: `Event ${i}`,
      category: "10K",
      distanceLabel: "10 km",
      startsAt: new Date(Date.now() + days(30)),
      venue: "Bonifacio High Street",
      area: "Taguig",
      address: "BGC, Taguig",
      imageUrl: "https://images.unsplash.com/photo-1",
      imageAlt: "Runners",
      organizer: "Run Club",
      isPublished: true,
      ...overrides,
    })
    .returning();
  const raceRows = raceInputs.length
    ? await db
        .insert(races)
        .values(
          raceInputs.map((r, j) => ({
            eventId: event.id,
            name: `Race ${j + 1}`,
            distanceKm: 5 * (j + 1),
            price: 1500,
            startTime: "06:00",
            cutoff: "2 hours",
            spotsLeft: 100,
            ...r,
          })),
        )
        .returning()
    : [];
  return { event, races: raceRows, race: raceRows[0] };
}

export async function linkOrganizer(eventId: string, userId: string) {
  await db.insert(eventOrganizers).values({ eventId, userId });
}

export function runner(overrides: Partial<Participant> = {}): Participant {
  return {
    fullName: "Juan dela Cruz",
    email: "juan@example.com",
    phone: "+63 917 123 4567",
    birthdate: "1990-05-01",
    gender: "Male",
    shirtSize: "M",
    emergencyName: "Maria dela Cruz",
    emergencyPhone: "+63 917 765 4321",
    ...overrides,
  };
}

// Insert an order directly (bypassing createOrder), with one runner per spot.
// Doesn't touch the race's spots_left.
export async function insertOrder(input: {
  userId: string;
  eventId: string;
  raceId: string;
  quantity?: number;
  unitPrice?: number;
  commission?: number;
  status?: OrderStatus;
  createdAt?: Date;
  paymentRequestId?: string;
  runners?: Partial<Participant>[];
}) {
  const quantity = input.quantity ?? 1;
  const unitPrice = input.unitPrice ?? 1500;
  const status = input.status ?? "paid";
  const [order] = await db
    .insert(orders)
    .values({
      userId: input.userId,
      eventId: input.eventId,
      raceId: input.raceId,
      quantity,
      unitPrice,
      total: unitPrice * quantity,
      commission: input.commission ?? 0,
      status,
      paidAt: status === "paid" ? new Date() : null,
      createdAt: input.createdAt,
      hitpayPaymentRequestId: input.paymentRequestId,
    })
    .returning();
  await db.insert(participants).values(
    Array.from({ length: quantity }, (_, i) => ({
      ...runner({ fullName: `Runner ${i + 1}`, ...input.runners?.[i] }),
      orderId: order.id,
      position: i + 1,
    })),
  );
  return order;
}

export async function createPayoutAccount(userId: string, gcashNumber = "09171234567") {
  const [row] = await db
    .insert(payoutAccounts)
    .values({ userId, holderName: "Ana Santos", gcashNumber })
    .returning();
  return row;
}

export async function getRace(id: string) {
  return (await db.select().from(races).where(eq(races.id, id)))[0];
}

export async function getOrder(id: string) {
  return (await db.select().from(orders).where(eq(orders.id, id)))[0];
}

export async function getEventRow(id: string) {
  return (await db.select().from(events).where(eq(events.id, id)))[0];
}

export async function getUser(id: string) {
  return (await db.select().from(user).where(eq(user.id, id)))[0];
}

export async function allOrders() {
  return db.select().from(orders);
}

export async function allPayouts() {
  return db.select().from(payouts);
}

export function formData(values: Record<string, string | undefined>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) data.append(key, value);
  }
  return data;
}

// Checkout form fields (`r{i}_{key}`) for these runners.
export function runnerFields(runners: Participant[]) {
  return Object.fromEntries(
    runners.flatMap((r, i) =>
      Object.entries(r).map(([key, value]) => [
        runnerField(i, key as keyof Participant),
        value,
      ]),
    ),
  );
}
