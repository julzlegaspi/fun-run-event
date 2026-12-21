import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import EventPage from "@/app/events/[slug]/page";
import CheckoutPage from "@/app/events/[slug]/checkout/page";

import { signInAs } from "../helpers/auth";
import { createEvent, createUser, days } from "../helpers/factories";

async function eventHtml(slug: string) {
  return renderToStaticMarkup(
    await EventPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) }),
  );
}

async function checkoutHtml(slug: string, race: string) {
  return renderToStaticMarkup(
    await CheckoutPage({
      params: Promise.resolve({ slug }),
      searchParams: Promise.resolve({ race, qty: "1" }),
    }),
  );
}

describe("event page", () => {
  it("sells tickets for an upcoming event, with no empty or dead sections", async () => {
    await createEvent({ slug: "only" });
    const html = await eventHtml("only");
    expect(html).toContain("Register now");
    expect(html).toContain("1 distance<");
    expect(html).not.toContain("More runs you might like");
    expect(html).not.toContain("Follow");
    expect(html).not.toContain("Free cancellation");
  });

  it("suggests other upcoming runs", async () => {
    await createEvent({ slug: "one" });
    await createEvent({ slug: "two", title: "Second Run" });
    const html = await eventHtml("one");
    expect(html).toContain("More runs you might like");
    expect(html).toContain("Second Run");
  });

  it("closes registration on the event and checkout pages once it has started", async () => {
    const { race } = await createEvent({
      slug: "past",
      startsAt: new Date(Date.now() - days(1)),
    });
    const html = await eventHtml("past");
    expect(html).toContain("Registration closed");
    expect(html).not.toContain("Register now");

    signInAs(await createUser());
    const checkout = await checkoutHtml("past", race.id);
    expect(checkout).toContain("Registration for this event has closed.");
    expect(checkout).not.toContain("<form");
  });
});
