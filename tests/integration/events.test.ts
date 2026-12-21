import { describe, expect, it } from "vitest";

import {
  getCheckoutRace,
  getEventBySlug,
  getEventSlugs,
  getEvents,
  getFeaturedEvent,
  getRelatedEvents,
  searchEvents,
} from "@/db/queries/events";

import { createEvent, days } from "../helpers/factories";

const soon = (n: number) => new Date(Date.now() + days(n));

describe("drafts", () => {
  it("never reach any public query", async () => {
    const { race: liveRace } = await createEvent({ slug: "live", title: "Live Run" });
    const { race: draftRace } = await createEvent({
      slug: "draft",
      title: "Draft Run",
      isPublished: false,
      isFeatured: true,
      startsAt: soon(1),
    });

    expect((await getEvents()).map((e) => e.slug)).toEqual(["live"]);
    expect((await searchEvents("Run")).map((e) => e.slug)).toEqual(["live"]);
    expect(await getEventSlugs()).toEqual([{ slug: "live" }]);
    expect(await getEventBySlug("draft")).toBeUndefined();
    expect(await getCheckoutRace("draft", draftRace.id)).toBeUndefined();
    expect((await getFeaturedEvent())?.slug).toBe("live");
    expect(await getCheckoutRace("live", liveRace.id)).toBeDefined();
  });
});

describe("past events", () => {
  it("leave every listing but keep their page", async () => {
    await createEvent({
      slug: "past",
      title: "Past Run",
      startsAt: soon(-1),
      isFeatured: true,
    });
    await createEvent({ slug: "next", title: "Next Run" });

    expect((await getEvents()).map((e) => e.slug)).toEqual(["next"]);
    expect((await searchEvents("Run")).map((e) => e.slug)).toEqual(["next"]);
    expect((await getFeaturedEvent())?.slug).toBe("next");
    const next = (await getEventBySlug("next"))!;
    expect(await getRelatedEvents(next)).toEqual([]);
    expect((await getEventBySlug("past"))?.title).toBe("Past Run");
  });
});

describe("getEvents", () => {
  it("lists events soonest first with races by distance", async () => {
    await createEvent({ slug: "later", startsAt: soon(20) });
    await createEvent({
      slug: "sooner",
      startsAt: soon(5),
      races: [
        { name: "21K", distanceKm: 21.1, price: 2000 },
        { name: "5K", distanceKm: 5, price: 800 },
      ],
    });

    const [first, second] = await getEvents();
    expect([first.slug, second.slug]).toEqual(["sooner", "later"]);
    expect(first.races.map((r) => r.name)).toEqual(["5K", "21K"]);
    expect(first.priceFrom).toBe(800);
  });
});

describe("searchEvents", () => {
  it("matches title, place, organizer and category case-insensitively", async () => {
    await createEvent({ slug: "a", title: "Sunrise Dash", area: "Cebu" });
    await createEvent({ slug: "b", title: "Moon Run", organizer: "Night Owls", category: "Trail" });

    expect((await searchEvents("sunrise")).map((e) => e.slug)).toEqual(["a"]);
    expect((await searchEvents("CEBU")).map((e) => e.slug)).toEqual(["a"]);
    expect((await searchEvents("owls")).map((e) => e.slug)).toEqual(["b"]);
    expect((await searchEvents("trail")).map((e) => e.slug)).toEqual(["b"]);
    expect(await searchEvents("nothing matches")).toEqual([]);
    expect(await searchEvents("   ")).toHaveLength(2);
  });

  it("treats LIKE wildcards literally", async () => {
    await createEvent({ slug: "a", title: "Plain" });
    expect(await searchEvents("%")).toEqual([]);
    expect(await searchEvents("_")).toEqual([]);
  });
});

describe("getCheckoutRace", () => {
  it("only finds a race that belongs to the event", async () => {
    const { event, race } = await createEvent({ slug: "one" });
    const { race: other } = await createEvent({ slug: "two" });

    const checkout = await getCheckoutRace("one", race.id);
    expect(checkout?.eventId).toBe(event.id);
    expect(checkout?.race.id).toBe(race.id);
    expect(await getCheckoutRace("one", other.id)).toBeUndefined();
    expect(await getCheckoutRace("missing", race.id)).toBeUndefined();
  });
});

describe("getFeaturedEvent", () => {
  it("prefers the featured event, else the next one", async () => {
    expect(await getFeaturedEvent()).toBeUndefined();
    await createEvent({ slug: "next", startsAt: soon(2) });
    expect((await getFeaturedEvent())?.slug).toBe("next");
    await createEvent({ slug: "featured", startsAt: soon(40), isFeatured: true });
    expect((await getFeaturedEvent())?.slug).toBe("featured");
  });
});

describe("getRelatedEvents", () => {
  it("excludes the event itself and puts the same category first", async () => {
    await createEvent({ slug: "self", category: "Trail" });
    await createEvent({ slug: "other-cat", category: "5K", startsAt: soon(1) });
    await createEvent({ slug: "same-cat", category: "Trail", startsAt: soon(50) });

    const self = (await getEventBySlug("self"))!;
    const related = await getRelatedEvents(self, 4);
    expect(related.map((e) => e.slug)).toEqual(["same-cat", "other-cat"]);
    expect(await getRelatedEvents(self, 1)).toHaveLength(1);
  });
});
