import { describe, expect, it } from "vitest";

import {
  dashboardHref,
  formatRevenue,
  fromManilaInput,
  isAdmin,
  isOrganizer,
  percent,
  raceField,
  SLUG,
  slugify,
  toManilaInput,
} from "@/lib/dashboard";

describe("roles", () => {
  it("treats admins as organizers too", () => {
    expect(isOrganizer({ role: "admin" })).toBe(true);
    expect(isOrganizer({ role: "organizer" })).toBe(true);
    expect(isOrganizer({ role: "participant" })).toBe(false);
    expect(isOrganizer({ role: null })).toBe(false);
    expect(isAdmin({ role: "organizer" })).toBe(false);
    expect(isAdmin({ role: "admin" })).toBe(true);
  });
});

describe("slugs", () => {
  it("slugifies titles into valid slugs", () => {
    expect(slugify("  Manila Night Run 2026! ")).toBe("manila-night-run-2026");
    expect(slugify("Takbo — para sa Kalikasan")).toBe("takbo-para-sa-kalikasan");
    expect(slugify("Parañaque 10K")).toBe("paranaque-10k");
    expect(SLUG.test(slugify("___Hello   World___"))).toBe(true);
  });

  it("rejects malformed slugs", () => {
    expect(SLUG.test("ok-slug-1")).toBe(true);
    for (const bad of ["Upper", "two--dashes", "-lead", "trail-", "sp ace", ""]) {
      expect(SLUG.test(bad)).toBe(false);
    }
  });
});

describe("Manila time inputs", () => {
  it("round-trips datetime-local values as UTC+8", () => {
    const date = fromManilaInput("2026-11-02T06:00");
    expect(date?.toISOString()).toBe("2026-11-01T22:00:00.000Z");
    expect(toManilaInput(date!.toISOString())).toBe("2026-11-02T06:00");
  });

  it("rejects malformed or impossible values", () => {
    expect(fromManilaInput("")).toBeUndefined();
    expect(fromManilaInput("2026-11-02")).toBeUndefined();
    expect(fromManilaInput("2026-13-40T06:00")).toBeUndefined();
  });
});

describe("helpers", () => {
  it("builds dashboard links", () => {
    expect(dashboardHref()).toBe("/dashboard");
    expect(dashboardHref("bgc")).toBe("/dashboard/events/bgc");
    expect(dashboardHref("bgc", "orders")).toBe("/dashboard/events/bgc/orders");
    expect(raceField(2, "capacity")).toBe("race2_capacity");
  });

  it("clamps percentages and avoids dividing by zero", () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(5, 0)).toBe(0);
    expect(percent(12, 10)).toBe(100);
  });

  it("shows zero revenue as ₱0, not Free", () => {
    expect(formatRevenue(0)).toBe("₱0");
    expect(formatRevenue(2500)).toBe("₱2,500");
  });
});
