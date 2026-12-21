import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import DashboardPage from "@/app/dashboard/page";
import {
  addOrganizerAction,
  createEventAction,
  deleteEventAction,
  recheckPaymentAction,
  removeOrganizerAction,
  updateEventAction,
} from "@/app/dashboard/events/[slug]/actions";
import { GET as participantsCsv } from "@/app/dashboard/events/[slug]/participants.csv/route";
import { db } from "@/db";
import { getEventStats, getParticipants, searchOrders } from "@/db/queries/dashboard";
import {
  getManagedEvents,
  hasDashboardAccess,
  listOrganizers,
  promoteToOrganizer,
} from "@/db/queries/organizers";
import { eventOrganizers, events, races } from "@/db/schema";
import { requireEventManager, requireOrganizer } from "@/lib/session";

import { signInAs, signOut } from "../helpers/auth";
import {
  createEvent,
  createPayoutAccount,
  createUser,
  formData,
  getEventRow,
  getOrder,
  getRace,
  getUser,
  insertOrder,
  linkOrganizer,
} from "../helpers/factories";
import { hitpay, paymentRequest } from "../helpers/hitpay";
import { expectNotFound, redirectOf } from "../helpers/navigation";

type RaceForm = {
  id?: string;
  name?: string;
  km?: string;
  price?: string;
  startTime?: string;
  cutoff?: string;
  minAge?: string;
  capacity?: string;
};

// A valid event form; race rows use stable keys 0, 1, …
function eventForm(
  overrides: Record<string, string | undefined> = {},
  raceRows: RaceForm[] = [{}],
) {
  const values: Record<string, string | undefined> = {
    title: "Manila Night Run",
    slug: "",
    category: "Night run",
    distance: "10 km",
    startsAt: "2030-03-01T19:00",
    venue: "Rizal Park",
    area: "Manila",
    address: "Ermita, Manila",
    imageUrl: "https://images.unsplash.com/photo-123-abc?w=100",
    imageAlt: "Runners at night",
    status: "",
    organizer: "Night Owls",
    about: "First paragraph\nstill first.\n\nSecond paragraph.",
    included: "Shirt\n\nMedal\n",
    ...overrides,
  };
  raceRows.forEach((r, i) => {
    const race = {
      name: "10K", km: "10", price: "1200", startTime: "19:30",
      cutoff: "2 hours", minAge: "0", capacity: "100", ...r,
    };
    for (const [key, value] of Object.entries(race)) values[`race${i}_${key}`] = value;
  });
  return formData(values);
}

async function organizer() {
  const user = await createUser({ role: "organizer" });
  signInAs(user);
  return user;
}

describe("access control", () => {
  it("requires sign-in, then organizer access, and 404s otherwise", async () => {
    expect(await redirectOf(requireOrganizer("/dashboard"))).toBe("/sign-in?next=%2Fdashboard");

    const participant = await createUser();
    signInAs(participant);
    await expectNotFound(requireOrganizer("/dashboard"));

    const { event } = await createEvent({ slug: "co-run" });
    await linkOrganizer(event.id, participant.id);
    await expect(requireOrganizer("/dashboard")).resolves.toBeDefined();
  });

  it("only lets linked organizers and admins manage an event, drafts included", async () => {
    const { event } = await createEvent({ slug: "secret", isPublished: false });
    const owner = await createUser({ role: "organizer" });
    await linkOrganizer(event.id, owner.id);

    signInAs(await createUser({ role: "organizer" }));
    await expectNotFound(requireEventManager("secret", "/x"));
    await expectNotFound(requireEventManager("missing", "/x"));

    signInAs(owner);
    expect((await requireEventManager("secret", "/x")).event.id).toBe(event.id);
    signInAs(await createUser({ role: "admin" }));
    expect((await requireEventManager("secret", "/x")).event.id).toBe(event.id);
  });

  it("lists only the events a user manages; admins see all", async () => {
    const user = await createUser({ role: "organizer" });
    const { event: mine } = await createEvent({ slug: "mine" });
    await createEvent({ slug: "theirs" });
    await linkOrganizer(mine.id, user.id);

    expect((await getManagedEvents(user)).map((e) => e.slug)).toEqual(["mine"]);
    expect(await getManagedEvents(await createUser())).toEqual([]);
    expect(await getManagedEvents(await createUser({ role: "admin" }))).toHaveLength(2);
    expect(await hasDashboardAccess(await createUser())).toBe(false);
  });

  it("renders the dashboard home for organizers and 404s for participants", async () => {
    expect(await redirectOf(DashboardPage())).toBe("/sign-in?next=%2Fdashboard");

    signInAs(await createUser());
    await expectNotFound(DashboardPage());

    const user = await createUser({ role: "organizer" });
    const { event, race } = await createEvent({ slug: "home-run", title: "Home Run" });
    await linkOrganizer(event.id, user.id);
    await insertOrder({ userId: user.id, eventId: event.id, raceId: race.id, status: "paid" });
    signInAs(user);

    const html = renderToStaticMarkup(await DashboardPage());
    expect(html).toContain("Your events");
    expect(html).toContain("Home Run");
    expect(html).toContain('href="/dashboard/events/home-run"');
  });

  it("protects every event action the same way", async () => {
    const { event, race } = await createEvent({ slug: "guarded" });
    const buyer = await createUser();
    const order = await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id });
    signInAs(await createUser({ role: "organizer" }));

    await expectNotFound(updateEventAction({}, eventForm({ currentSlug: "guarded" })));
    await expectNotFound(deleteEventAction({}, formData({ slug: "guarded" })));
    await expectNotFound(addOrganizerAction({}, formData({ slug: "guarded", email: buyer.email })));
    await expectNotFound(removeOrganizerAction(formData({ slug: "guarded", userId: buyer.id })));
    await expectNotFound(recheckPaymentAction(formData({ slug: "guarded", orderId: order.id })));
  });
});

describe("createEventAction", () => {
  it("creates the event and its races, linking the creator", async () => {
    const user = await organizer();
    const url = await redirectOf(
      createEventAction({}, eventForm({}, [{ name: "5K", km: "5", price: "0", capacity: "50" }, { name: "21K", km: "21.1" }])),
    );
    expect(url).toBe("/dashboard/events/manila-night-run");

    const event = await db.query.events.findFirst({
      where: eq(events.slug, "manila-night-run"),
      with: { races: true },
    });
    expect(event).toMatchObject({
      title: "Manila Night Run",
      isPublished: false,
      isFeatured: false,
      commissionBps: null,
      imageUrl: "https://images.unsplash.com/photo-123-abc?w=1920&q=80&fm=jpg&fit=crop",
      about: ["First paragraph still first.", "Second paragraph."],
      included: ["Shirt", "Medal"],
    });
    expect(event!.startsAt.toISOString()).toBe("2030-03-01T11:00:00.000Z");
    expect(event!.races.map((r) => [r.name, r.distanceKm, r.price, r.spotsLeft]).sort()).toEqual([
      ["21K", 21.1, 1200, 100],
      ["5K", 5, 0, 50],
    ]);
    expect((await listOrganizers(event!.id)).map((o) => o.userId)).toEqual([user.id]);
  });

  it("accepts up to two decimals in a distance", async () => {
    await organizer();
    await redirectOf(createEventAction({}, eventForm({}, [{ km: "1.1" }, { km: "4.35" }])));
    const event = await db.query.events.findFirst({ with: { races: true } });
    expect(event!.races.map((r) => r.distanceKm).sort()).toEqual([1.1, 4.35]);

    const state = await createEventAction({}, eventForm({ slug: "x" }, [{ km: "1.234" }]));
    expect(state.fieldErrors?.race0_km).toBeDefined();
  });

  it("refuses participants", async () => {
    signInAs(await createUser());
    expect(await createEventAction({}, eventForm())).toEqual({
      error: "Only organizers can create events.",
    });
  });

  it("returns field errors for invalid input", async () => {
    await organizer();
    const state = await createEventAction(
      {},
      eventForm(
        { title: "", slug: "Bad Slug", category: "Sprint", startsAt: "tomorrow", imageUrl: "https://example.com/x.jpg", status: "Hot" },
        [{ km: "0", price: "1.5", startTime: "25:00", capacity: "-1", minAge: "100", name: "" }],
      ),
    );
    expect(state.error).toBe("Check the highlighted fields.");
    expect(Object.keys(state.fieldErrors!).sort()).toEqual(
      [
        "title", "slug", "category", "startsAt", "imageUrl", "status",
        "race0_name", "race0_km", "race0_price", "race0_startTime", "race0_minAge", "race0_capacity",
      ].sort(),
    );
    expect(state.values?.title).toBe("");
    expect(await db.select().from(events)).toEqual([]);
  });

  it("requires at least one race and reserves the 'new' slug", async () => {
    await organizer();
    expect((await createEventAction({}, eventForm({}, []))).fieldErrors?.races).toBeDefined();
    expect((await createEventAction({}, eventForm({ slug: "new" }))).fieldErrors?.slug).toBeDefined();
  });

  it("reports a taken slug on the slug field", async () => {
    await organizer();
    await createEvent({ slug: "manila-night-run" });
    const state = await createEventAction({}, eventForm());
    expect(state.fieldErrors).toEqual({ slug: "Another event already uses this URL." });
  });

  it("only lets admins feature events or set commission", async () => {
    await organizer();
    await redirectOf(createEventAction({}, eventForm({ isFeatured: "on", commissionPercent: "20" })));
    expect(await db.query.events.findFirst()).toMatchObject({ isFeatured: false, commissionBps: null });

    signInAs(await createUser({ role: "admin" }));
    await redirectOf(
      createEventAction({}, eventForm({ slug: "admin-run", isFeatured: "on", commissionPercent: "7.5" })),
    );
    expect(await db.query.events.findFirst({ where: eq(events.slug, "admin-run") })).toMatchObject({
      isFeatured: true,
      commissionBps: 750,
    });

    const bad = await createEventAction({}, eventForm({ slug: "x", commissionPercent: "60" }));
    expect(bad.fieldErrors?.commissionPercent).toBeDefined();
  });

  it("only accepts the creator's own payout account", async () => {
    const user = await organizer();
    const someone = await createUser({ role: "organizer" });
    const theirs = await createPayoutAccount(someone.id, "09181112222");
    expect(
      (await createEventAction({}, eventForm({ payoutAccountId: theirs.id }))).fieldErrors,
    ).toEqual({ payoutAccountId: "Choose one of the organizers' GCash accounts." });

    const mine = await createPayoutAccount(user.id, "09193334444");
    await redirectOf(createEventAction({}, eventForm({ payoutAccountId: mine.id })));
    expect((await db.query.events.findFirst())?.payoutAccountId).toBe(mine.id);
  });
});

describe("updateEventAction", () => {
  async function managedEvent(input: Parameters<typeof createEvent>[0] = {}) {
    const user = await organizer();
    const created = await createEvent({ slug: "manila-night-run", isPublished: false, ...input });
    await linkOrganizer(created.event.id, user.id);
    return { user, ...created };
  }

  it("rewrites spots left from capacity minus held spots", async () => {
    const { event, race } = await managedEvent({ races: [{ spotsLeft: 7 }] });
    const buyer = await createUser();
    await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, quantity: 2 });
    await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, quantity: 1, status: "pending" });
    await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, quantity: 4, status: "expired" });

    const state = await updateEventAction(
      {},
      eventForm({ currentSlug: "manila-night-run", slug: "manila-night-run" }, [{ id: race.id, capacity: "20" }]),
    );
    expect(state).toEqual({ success: "Saved." });
    expect((await getRace(race.id)).spotsLeft).toBe(17);
    expect((await getEventStats(event.id)).capacity).toBe(20);
  });

  it("won't shrink capacity below the spots already taken", async () => {
    const { event, race } = await managedEvent();
    const buyer = await createUser();
    await insertOrder({ userId: buyer.id, eventId: event.id, raceId: race.id, quantity: 3 });

    const state = await updateEventAction(
      {},
      eventForm({ currentSlug: "manila-night-run", slug: "manila-night-run", title: "Renamed" }, [{ id: race.id, name: "10K", capacity: "2" }]),
    );
    expect(state.fieldErrors).toEqual({ race0_capacity: "3 spots are already taken in 10K." });
    // The whole save rolled back.
    expect((await getEventRow(event.id)).title).not.toBe("Renamed");
  });

  it("won't remove a race with orders, but removes empty ones", async () => {
    const { event, races: [sold, empty] } = await managedEvent({ races: [{}, {}] });
    const buyer = await createUser();
    await insertOrder({ userId: buyer.id, eventId: event.id, raceId: sold.id, status: "canceled" });

    const blocked = await updateEventAction(
      {},
      eventForm({ currentSlug: "manila-night-run", slug: "manila-night-run" }, [{ id: empty.id }]),
    );
    expect(blocked.error).toMatch(/can't be removed/);

    await updateEventAction(
      {},
      eventForm({ currentSlug: "manila-night-run", slug: "manila-night-run" }, [{ id: sold.id }]),
    );
    expect((await db.select().from(races)).map((r) => r.id)).toEqual([sold.id]);
  });

  it("rejects race ids from another event", async () => {
    await managedEvent();
    const { race: foreign } = await createEvent();
    const state = await updateEventAction(
      {},
      eventForm({ currentSlug: "manila-night-run", slug: "manila-night-run" }, [{ id: foreign.id }]),
    );
    expect(state.error).toBe("This race no longer exists. Reload the page.");
  });

  it("keeps a live event's URL fixed", async () => {
    await managedEvent({ isPublished: true });
    const state = await updateEventAction(
      {},
      eventForm({ currentSlug: "manila-night-run", slug: "new-url", isPublished: "on" }),
    );
    expect(state.error).toBe("Unpublish the event before changing its URL.");
  });

  it("moves a draft to a new URL", async () => {
    const { race } = await managedEvent();
    const url = await redirectOf(
      updateEventAction({}, eventForm({ currentSlug: "manila-night-run", slug: "renamed" }, [{ id: race.id }])),
    );
    expect(url).toBe("/dashboard/events/renamed/edit");
  });

  it("keeps featuring and commission unless an admin changes them", async () => {
    const { event, race } = await managedEvent({ isFeatured: true, commissionBps: 300 });
    await updateEventAction(
      {},
      eventForm({ currentSlug: "manila-night-run", slug: "manila-night-run", commissionPercent: "0" }, [{ id: race.id }]),
    );
    expect(await getEventRow(event.id)).toMatchObject({ isFeatured: true, commissionBps: 300 });

    signInAs(await createUser({ role: "admin" }));
    await updateEventAction(
      {},
      eventForm({ currentSlug: "manila-night-run", slug: "manila-night-run", commissionPercent: "" }, [{ id: race.id }]),
    );
    expect(await getEventRow(event.id)).toMatchObject({ isFeatured: false, commissionBps: null });
  });
});

describe("deleteEventAction", () => {
  it("deletes events without orders only", async () => {
    const user = await organizer();
    const { event: empty } = await createEvent({ slug: "empty" });
    const { event: sold, race } = await createEvent({ slug: "sold" });
    await linkOrganizer(empty.id, user.id);
    await linkOrganizer(sold.id, user.id);
    await insertOrder({ userId: user.id, eventId: sold.id, raceId: race.id, status: "expired" });

    expect(await redirectOf(deleteEventAction({}, formData({ slug: "empty" })))).toBe("/dashboard");
    expect(await getEventRow(empty.id)).toBeUndefined();
    expect((await deleteEventAction({}, formData({ slug: "sold" }))).error).toMatch(/has orders/);
    expect(await getEventRow(sold.id)).toBeDefined();
  });
});

describe("organizers", () => {
  it("adds existing users by email and promotes them", async () => {
    const user = await organizer();
    const { event } = await createEvent({ slug: "team" });
    await linkOrganizer(event.id, user.id);
    const friend = await createUser({ email: "friend@example.com" });

    expect((await addOrganizerAction({}, formData({ slug: "team", email: "nope" }))).error).toMatch(/valid email/);
    expect((await addOrganizerAction({}, formData({ slug: "team", email: "ghost@example.com" }))).error).toMatch(/No account/);

    const state = await addOrganizerAction({}, formData({ slug: "team", email: "Friend@Example.com" }));
    expect(state.success).toMatch(/can now manage/);
    expect((await getUser(friend.id)).role).toBe("organizer");
    // Adding twice is harmless.
    await addOrganizerAction({}, formData({ slug: "team", email: "friend@example.com" }));
    expect(await listOrganizers(event.id)).toHaveLength(2);
  });

  it("never removes the last organizer", async () => {
    const user = await organizer();
    const other = await createUser({ role: "organizer" });
    const { event } = await createEvent({ slug: "team" });
    await linkOrganizer(event.id, user.id);

    await removeOrganizerAction(formData({ slug: "team", userId: user.id }));
    expect(await listOrganizers(event.id)).toHaveLength(1);

    await linkOrganizer(event.id, other.id);
    await removeOrganizerAction(formData({ slug: "team", userId: other.id }));
    expect((await listOrganizers(event.id)).map((o) => o.userId)).toEqual([user.id]);
  });

  it("promoteToOrganizer never demotes an admin", async () => {
    const admin = await createUser({ role: "admin" });
    const participant = await createUser();
    await promoteToOrganizer(admin.id);
    await promoteToOrganizer(participant.id);
    expect((await getUser(admin.id)).role).toBe("admin");
    expect((await getUser(participant.id)).role).toBe("organizer");
  });
});

describe("orders and participants", () => {
  async function eventWithOrders() {
    const user = await organizer();
    const { event, races: [tenK, fiveK] } = await createEvent({
      slug: "kits",
      startsAt: new Date("2030-06-15T22:00:00Z"),
      races: [{ name: "10K", distanceKm: 10 }, { name: "5K", distanceKm: 5 }],
    });
    await linkOrganizer(event.id, user.id);
    const buyer = await createUser({ email: "buyer@example.com" });
    const paid = await insertOrder({
      userId: buyer.id, eventId: event.id, raceId: tenK.id, quantity: 2, commission: 150,
      runners: [{ fullName: "Zed" }, { fullName: "=HYPERLINK(\"x\")", birthdate: "2000-01-01" }],
    });
    const pending = await insertOrder({
      userId: buyer.id, eventId: event.id, raceId: fiveK.id, status: "pending",
      runners: [{ fullName: "Pending Pat" }], paymentRequestId: "pr_1",
    });
    return { user, event, tenK, fiveK, paid, pending };
  }

  it("summarises sales per race", async () => {
    const { event, tenK } = await eventWithOrders();
    const stats = await getEventStats(event.id);
    expect(stats).toMatchObject({ runners: 2, pending: 1, revenue: 3000, commission: 150 });
    const tenKStats = stats.races.find((r) => r.raceId === tenK.id)!;
    expect(tenKStats).toMatchObject({ runners: 2, capacity: 102, hasOrders: true });
  });

  it("lists only confirmed runners with their race-day age", async () => {
    const { event, tenK } = await eventWithOrders();
    const runners = await getParticipants(event);
    expect(runners.map((r) => r.fullName)).toEqual(["=HYPERLINK(\"x\")", "Zed"]);
    expect(runners[0].age).toBe(30);
    expect(await getParticipants(event, tenK.id)).toHaveLength(2);
  });

  it("searches orders by id prefix, email or runner name", async () => {
    const { event, paid, pending } = await eventWithOrders();
    expect((await searchOrders(event.id, {})).map((o) => o.id)).toEqual([pending.id, paid.id]);
    expect((await searchOrders(event.id, { q: "pat" })).map((o) => o.id)).toEqual([pending.id]);
    expect((await searchOrders(event.id, { q: paid.id.slice(0, 8) })).map((o) => o.id)).toEqual([paid.id]);
    expect(await searchOrders(event.id, { q: "buyer@" })).toHaveLength(2);
    expect((await searchOrders(event.id, { status: "paid" }))[0]).toMatchObject({
      id: paid.id,
      buyerEmail: "buyer@example.com",
      runners: ["Zed", "=HYPERLINK(\"x\")"],
    });
    expect(await searchOrders(event.id, { q: "%" })).toEqual([]);
  });

  it("exports participants as CSV with formulas defused", async () => {
    await eventWithOrders();
    const res = await participantsCsv(new Request("https://fun.test/dashboard/events/kits/participants.csv"), {
      params: Promise.resolve({ slug: "kits" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="kits-participants.csv"');
    const text = await res.text();
    const lines = text.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^"Race","Full name"/);
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(text).not.toContain("Pending Pat");
  });

  it("hides the CSV from non-managers", async () => {
    await eventWithOrders();
    const req = () => participantsCsv(new Request("https://fun.test/x"), { params: Promise.resolve({ slug: "kits" }) });
    signOut();
    expect((await req()).status).toBe(404);
    signInAs(await createUser({ role: "organizer" }));
    expect((await req()).status).toBe(404);
  });

  it("re-checks payment only for orders on the event", async () => {
    const { pending } = await eventWithOrders();
    const { event: other, race } = await createEvent({ slug: "other" });
    const buyer = await createUser();
    const foreign = await insertOrder({
      userId: buyer.id, eventId: other.id, raceId: race.id, status: "pending", paymentRequestId: "pr_9",
    });
    hitpay.on("GET", "/v1/payment-requests/pr_1", {
      body: paymentRequest({ status: "completed", payments: [{ id: "pay_1", status: "succeeded" }] }),
    });

    await recheckPaymentAction(formData({ slug: "kits", orderId: foreign.id }));
    expect(hitpay.requests).toHaveLength(0);
    await recheckPaymentAction(formData({ slug: "kits", orderId: pending.id }));
    expect((await getOrder(pending.id)).status).toBe("paid");
  });
});

it("cascades organizer links when an event is deleted", async () => {
  const user = await createUser();
  const { event } = await createEvent();
  await linkOrganizer(event.id, user.id);
  await db.delete(events).where(eq(events.id, event.id));
  expect(await db.select().from(eventOrganizers)).toEqual([]);
});
