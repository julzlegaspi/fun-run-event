import { describe, expect, it } from "vitest";

import {
  commissionFor,
  formatGcashNumber,
  formatPercent,
  MAX_COMMISSION_BPS,
  normalizeGcashNumber,
  parsePercent,
  payoutAccountLabel,
} from "@/lib/payouts";
import {
  ageOn,
  checkoutHref,
  orderHref,
  runnerField,
} from "@/lib/registrations";

describe("commission", () => {
  it("rounds to whole pesos", () => {
    expect(commissionFor(1500, 500)).toBe(75);
    expect(commissionFor(999, 250)).toBe(25); // 24.975
    expect(commissionFor(0, 500)).toBe(0);
  });

  it("parses percentages to basis points within the cap", () => {
    expect(parsePercent("5")).toBe(500);
    expect(parsePercent("7.5")).toBe(750);
    expect(parsePercent("0")).toBe(0);
    expect(parsePercent("50")).toBe(MAX_COMMISSION_BPS);
    expect(parsePercent("50.01")).toBeUndefined();
    expect(parsePercent("-1")).toBeUndefined();
    expect(parsePercent("1.234")).toBeUndefined();
    expect(parsePercent("abc")).toBeUndefined();
    expect(parsePercent("")).toBeUndefined();
  });

  it("formats basis points as percentages", () => {
    expect(formatPercent(500)).toBe("5%");
    expect(formatPercent(750)).toBe("7.5%");
  });

  it("labels payout accounts with only the last four digits", () => {
    expect(
      payoutAccountLabel({ id: "a", holderName: "Ana Santos", gcashLast4: "4567" }),
    ).toBe("Ana Santos · GCash ••4567");
  });
});

describe("GCash numbers", () => {
  it("normalizes the usual ways of writing a PH mobile number", () => {
    for (const input of [
      "09171234567",
      "0917 123 4567",
      "0917-123-4567",
      " 9171234567 ",
      "639171234567",
      "+63 917 123 4567",
      "+63 (917) 123-4567",
    ]) {
      expect(normalizeGcashNumber(input), input).toBe("09171234567");
    }
  });

  it("rejects anything that isn't a PH mobile number", () => {
    for (const input of ["", "0917123456", "091712345678", "08171234567", "(02) 8123 4567", "+1 917 123 4567", "0917abc4567"]) {
      expect(normalizeGcashNumber(input), input).toBeUndefined();
    }
  });

  it("formats numbers for display", () => {
    expect(formatGcashNumber("09171234567")).toBe("0917 123 4567");
  });
});

describe("registrations", () => {
  it("computes age on race day", () => {
    expect(ageOn("2000-06-15", "2026-06-14")).toBe(25);
    expect(ageOn("2000-06-15", "2026-06-15")).toBe(26);
    expect(ageOn("2000-06-15", "2026-06-15T22:00:00.000Z")).toBe(26);
    // 22:00 UTC on the 15th is already the 16th in Manila.
    expect(ageOn("2000-06-16", "2026-06-15T22:00:00.000Z")).toBe(26);
    expect(ageOn("2000-06-17", "2026-06-15T22:00:00.000Z")).toBe(25);
    expect(ageOn("2000-12-31", "2026-01-01")).toBe(25);
  });

  it("builds links and field names", () => {
    expect(orderHref({ id: "abc" })).toBe("/orders/abc");
    expect(checkoutHref("bgc", "race-1", 2)).toBe(
      "/events/bgc/checkout?race=race-1&qty=2",
    );
    expect(runnerField(0, "fullName")).toBe("r0_fullName");
  });
});
