import { vi } from "vitest";

// Stand-in for @/lib/auth. getSession returns whoever signInAs() set; the
// other Better Auth endpoints are mocks for the auth/account action tests.
type SessionUser = {
  id: string;
  name: string;
  email: string;
  role?: string | null;
};

let current: SessionUser | null = null;

export function signInAs(user: SessionUser) {
  current = user;
}

export function signOut() {
  current = null;
}

export const googleEnabled = false;

export const auth = {
  api: {
    getSession: vi.fn(async () =>
      current
        ? {
            user: { emailVerified: true, image: null, ...current },
            session: { id: "session", userId: current.id },
          }
        : null,
    ),
    signInEmail: vi.fn(),
    signUpEmail: vi.fn(),
    signInSocial: vi.fn(),
    signOut: vi.fn(),
    requestPasswordReset: vi.fn(),
    resetPassword: vi.fn(),
    updateUser: vi.fn(),
    changePassword: vi.fn(),
  },
};
