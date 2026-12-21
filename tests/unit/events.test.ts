import { describe, expect, it } from "vitest";

import {
  eventDay,
  eventHref,
  formatEventDate,
  formatKm,
  formatMoney,
  formatPrice,
  formatTime,
  hasStarted,
  manilaDate,
  raceDaySchedule,
  type Race,
  type RunEvent,
} from "@/lib/events";

function race(overrides: Partial<Race>): Race {
  return {
    id: "r",
    name: "10K",
    km: 10,
    price: 1000,
    startTime: "06:00",
    cutoff: "2 hours",
    minAge: 0,
    spotsLeft: 10,
    ...overrides,
  };
}

const event: RunEvent = {
  slug: "bgc-10k",
  title: "BGC 10K",
  category: "10K",
  distance: "10 km",
  startsAt: "2026-11-01T22:00:00.000Z", // Mon 2 Nov, 6:00 AM Manila
  venue: "BGC",
  area: "Taguig",
  address: "BGC",
  priceFrom: 800,
  image: { src: "https://images.unsplash.com/photo-x", alt: "x" },
  organizer: "Run Club",
  races: [
    race({ name: "21K", startTime: "05:00" }),
    race({ name: "5K", startTime: "06:30" }),
  ],
  about: [],
  included: [],
};

describe("formatters", () => {
  it("formats distances", () => {
    expect(formatKm(21.1)).toBe("21.1 km");
    expect(formatKm(0.5)).toBe("500 m");
  });

  it("formats 24h times as 12h", () => {
    expect(formatTime("00:05")).toBe("12:05 AM");
    expect(formatTime("06:30")).toBe("6:30 AM");
    expect(formatTime("12:00")).toBe("12:00 PM");
    expect(formatTime("18:45")).toBe("6:45 PM");
  });

  it("shows zero as Free", () => {
    expect(formatMoney(0)).toBe("Free");
    expect(formatMoney(1500)).toBe("₱1,500");
    expect(formatPrice(0)).toBe("Free");
    expect(formatPrice(1500)).toBe("From ₱1,500");
  });

  it("formats dates in Manila time", () => {
    expect(eventDay(event.startsAt)).toEqual({ day: "2", month: "Nov" });
    expect(formatEventDate(event.startsAt)).toMatch(/^Mon, Nov 2, 6:00\sAM$/);
  });
});

describe("event pages", () => {
  it("builds the event URL", () => {
    expect(eventHref(event)).toBe("/events/bgc-10k");
  });

  it("closes registration at the start time", () => {
    const start = new Date(event.startsAt).getTime();
    expect(hasStarted(event, start - 1)).toBe(false);
    expect(hasStarted(event, start)).toBe(true);
  });

  it("uses the Manila calendar day", () => {
    expect(manilaDate("2026-11-01T15:59:00.000Z")).toBe("2026-11-01");
    expect(manilaDate("2026-11-01T16:00:00.000Z")).toBe("2026-11-02");
  });

  it("wraps late-night schedules past midnight", () => {
    const night = { ...event, races: [race({ name: "10K", startTime: "23:00" })] };
    expect(raceDaySchedule(night).at(-1)?.time).toBe("00:30");
    const early = { ...event, races: [race({ name: "10K", startTime: "00:30" })] };
    expect(raceDaySchedule(early)[0].time).toBe("23:30");
  });

  it("builds the race-day schedule around the flag-off times", () => {
    expect(raceDaySchedule(event)).toEqual([
      { time: "04:00", label: "Race village opens, bag drop" },
      { time: "04:45", label: "Group warm-up" },
      { time: "05:00", label: "21K flag-off" },
      { time: "06:30", label: "5K flag-off" },
      { time: "08:00", label: "Finisher celebrations and prizes" },
    ]);
  });
});
