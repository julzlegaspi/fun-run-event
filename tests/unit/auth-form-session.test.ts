import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";

import {
  errorMessage,
  field,
  isEmail,
  messages,
  password,
} from "@/lib/auth-form";
import { safeRedirect } from "@/lib/session";

import { formData } from "../helpers/factories";

describe("form fields", () => {
  it("trims fields but not passwords", () => {
    const data = formData({ name: "  Ana  ", pw: "  secret  " });
    expect(field(data, "name")).toBe("Ana");
    expect(password(data, "pw")).toBe("  secret  ");
    expect(field(data, "missing")).toBe("");
    expect(password(data, "missing")).toBe("");
  });

  it("checks email shape", () => {
    expect(isEmail("ana@example.com")).toBe(true);
    for (const bad of ["", "ana", "ana@", "ana@example", "a na@example.com"]) {
      expect(isEmail(bad)).toBe(false);
    }
  });
});

describe("errorMessage", () => {
  it("maps Better Auth error codes to friendly copy", () => {
    const error = new APIError("UNAUTHORIZED", {
      code: "INVALID_EMAIL_OR_PASSWORD",
      message: "Invalid email or password",
    });
    expect(errorMessage(error)).toBe(messages.INVALID_EMAIL_OR_PASSWORD);
  });

  it("handles rate limits and unknown codes", () => {
    expect(errorMessage(new APIError("TOO_MANY_REQUESTS"))).toMatch(/Too many attempts/);
    expect(
      errorMessage(new APIError("BAD_REQUEST", { code: "NOPE", message: "Raw message" })),
    ).toBe("Raw message");
  });

  it("hides unexpected errors behind a generic message", () => {
    expect(errorMessage(new Error("db down"))).toBe(
      "Something went wrong. Please try again.",
    );
  });
});

describe("safeRedirect", () => {
  it("keeps same-site paths", () => {
    expect(safeRedirect("/events/bgc?x=1")).toBe("/events/bgc?x=1");
  });

  it("refuses anything that could leave the site", () => {
    for (const bad of [
      "https://evil.test",
      "//evil.test",
      "/\\evil.test",
      "events",
      "",
      undefined,
      42,
    ]) {
      expect(safeRedirect(bad)).toBe("/account");
    }
    expect(safeRedirect("//evil.test", "/")).toBe("/");
  });
});
