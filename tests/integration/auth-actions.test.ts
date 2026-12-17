import { APIError } from "better-auth/api";
import { describe, expect, it, vi } from "vitest";

import {
  requestPasswordResetAction,
  resetPasswordAction,
  signInAction,
  signInWithGoogleAction,
  signUpAction,
} from "@/app/(auth)/actions";
import {
  becomeOrganizerAction,
  changePasswordAction,
  updateNameAction,
} from "@/app/account/actions";

import { auth, signInAs } from "../helpers/auth";
import { createUser, formData, getUser } from "../helpers/factories";
import { redirectOf } from "../helpers/navigation";

const api = vi.mocked(auth.api);

describe("signInAction", () => {
  it("validates before calling Better Auth", async () => {
    expect(await signInAction({}, formData({ email: "bad", password: "x" }))).toEqual({
      error: "Enter your email and password.",
      values: { email: "bad" },
    });
    expect(api.signInEmail).not.toHaveBeenCalled();
  });

  it("only redirects to same-site paths", async () => {
    const ok = await signInAction({}, formData({ email: "a@b.co", password: "pw", next: "/events/x" }));
    expect(ok).toEqual({ redirectTo: "/events/x" });
    const evil = await signInAction({}, formData({ email: "a@b.co", password: "pw", next: "//evil.test" }));
    expect(evil).toEqual({ redirectTo: "/account" });
  });

  it("shows friendly errors", async () => {
    api.signInEmail.mockRejectedValueOnce(
      new APIError("UNAUTHORIZED", { code: "INVALID_EMAIL_OR_PASSWORD" }),
    );
    expect((await signInAction({}, formData({ email: "a@b.co", password: "pw" }))).error).toBe(
      "That email and password don't match.",
    );
  });
});

describe("signUpAction", () => {
  const valid = { name: "Ana", email: "ana@example.com", password: "password1", confirmPassword: "password1" };

  it("validates each field", async () => {
    const cases: [Record<string, string>, string][] = [
      [{ name: "" }, "Enter your name."],
      [{ email: "x" }, "Enter a valid email address."],
      [{ password: "short", confirmPassword: "short" }, "Use at least 8 characters for your password."],
      [{ confirmPassword: "different" }, "Passwords don't match."],
    ];
    for (const [overrides, error] of cases) {
      expect((await signUpAction({}, formData({ ...valid, ...overrides }))).error).toBe(error);
    }
    expect(api.signUpEmail).not.toHaveBeenCalled();
  });

  it("promotes organizer sign-ups, and only those", async () => {
    const organizer = await createUser();
    const runner = await createUser();
    api.signUpEmail.mockResolvedValueOnce({ user: organizer } as never);
    await signUpAction({}, formData({ ...valid, accountType: "organizer" }));
    api.signUpEmail.mockResolvedValueOnce({ user: runner } as never);
    await signUpAction({}, formData({ ...valid, accountType: "admin" }));

    expect((await getUser(organizer.id)).role).toBe("organizer");
    expect((await getUser(runner.id)).role).toBe("participant");
  });
});

describe("Google sign-in", () => {
  it("passes a sanitised callback URL and redirects to Google", async () => {
    api.signInSocial.mockResolvedValueOnce({ url: "https://accounts.google.test/o" } as never);
    const url = await redirectOf(signInWithGoogleAction(formData({ next: "https://evil.test" })));
    expect(url).toBe("https://accounts.google.test/o");
    expect(api.signInSocial.mock.calls[0][0]).toMatchObject({
      body: { provider: "google", callbackURL: "/account" },
    });
  });
});

describe("password reset", () => {
  it("gives the same answer whether or not the account exists", async () => {
    const state = await requestPasswordResetAction({}, formData({ email: "who@example.com" }));
    expect(state.success).toMatch(/If an account exists for who@example.com/);
    expect((await requestPasswordResetAction({}, formData({ email: "nope" }))).error).toBeDefined();
  });

  it("validates the token and new password", async () => {
    expect((await resetPasswordAction({}, formData({ password: "password1", confirmPassword: "password1" }))).error).toMatch(/invalid or has expired/);
    expect((await resetPasswordAction({}, formData({ token: "t", password: "short", confirmPassword: "short" }))).error).toMatch(/at least 8/);
    expect((await resetPasswordAction({}, formData({ token: "t", password: "password1", confirmPassword: "password2" }))).error).toBe("Passwords don't match.");
    expect(await resetPasswordAction({}, formData({ token: "t", password: "password1", confirmPassword: "password1" }))).toEqual({
      redirectTo: "/sign-in?reset=1",
    });
  });
});

describe("account", () => {
  it("updates the name", async () => {
    expect((await updateNameAction({}, formData({ name: " " }))).error).toBe("Enter your name.");
    expect(await updateNameAction({}, formData({ name: "Ana" }))).toEqual({
      success: "Name updated.",
      values: { name: "Ana" },
    });
  });

  it("changes the password, revoking other sessions", async () => {
    expect((await changePasswordAction({}, formData({ password: "password1", confirmPassword: "password1" }))).error).toBe("Enter your current password.");
    await changePasswordAction({}, formData({ currentPassword: "old", password: "password1", confirmPassword: "password1" }));
    expect(api.changePassword.mock.calls[0][0]).toMatchObject({
      body: { currentPassword: "old", newPassword: "password1", revokeOtherSessions: true },
    });
  });

  it("lets a participant become an organizer, never demoting admins", async () => {
    const participant = await createUser();
    signInAs(participant);
    expect(await redirectOf(becomeOrganizerAction())).toBe("/dashboard/events/new");
    expect((await getUser(participant.id)).role).toBe("organizer");

    const admin = await createUser({ role: "admin" });
    signInAs(admin);
    await redirectOf(becomeOrganizerAction());
    expect((await getUser(admin.id)).role).toBe("admin");
  });
});
