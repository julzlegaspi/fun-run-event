import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import AboutPage from "@/app/about/page";
import HelpPage from "@/app/help/page";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";
import { EventPhoto } from "@/components/event/event-photo";
import { Collections } from "@/components/home/collections";
import { EventExplorer } from "@/components/home/event-explorer";
import { Hero } from "@/components/home/hero";
import { HowItWorks } from "@/components/home/how-it-works";
import { SiteFooter } from "@/components/site-footer";
import { categories } from "@/lib/events";

const pages: [string, ReactElement][] = [
  ["footer", createElement(SiteFooter)],
  ["hero", createElement(Hero)],
  ["collections", createElement(Collections)],
  ["how it works", createElement(HowItWorks)],
  ["about", createElement(AboutPage)],
  ["help", createElement(HelpPage)],
  ["privacy", createElement(PrivacyPage)],
  ["terms", createElement(TermsPage)],
];

describe("public content", () => {
  it.each(pages)("%s has no sample text, dead links or placeholder emails", (_, page) => {
    const html = renderToStaticMarkup(page);
    expect(html).not.toMatch(/sample content|\.example\b|QR code|race-day QR/i);
    expect(html).not.toContain('href="#"');
  });

  it.each([
    ["help", HelpPage],
    ["privacy", PrivacyPage],
    ["terms", TermsPage],
  ])("%s links to the support address", (_, Page) => {
    expect(renderToStaticMarkup(createElement(Page))).toContain(
      'href="mailto:hello@silibyte.com"',
    );
  });

  it("links homepage categories to their filtered list", () => {
    expect(renderToStaticMarkup(createElement(Hero))).toContain(
      'href="/events?category=Half%20marathon"',
    );
    expect(renderToStaticMarkup(createElement(Collections))).toContain(
      'href="/events?category=Night%20run"',
    );
  });

  it("shows a launch message instead of filters when there are no events", () => {
    const html = renderToStaticMarkup(
      createElement(EventExplorer, { events: [], categories }),
    );
    expect(html).toContain("No runs yet");
    expect(html).not.toContain("<button");
  });

  it("shows only the event's own photo", () => {
    const html = renderToStaticMarkup(
      createElement(EventPhoto, {
        photo: {
          src: "https://images.unsplash.com/photo-x?w=1920&q=80&fm=jpg&fit=crop",
          alt: "Start line",
        },
      }),
    );
    expect(html.match(/<img/g)).toHaveLength(1);
    expect(html).toContain('alt="Start line"');
  });
});
