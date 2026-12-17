// Stand-in for next/navigation: redirect() and notFound() throw like the real
// ones, but with an error tests can inspect.
export class NavigationError extends Error {
  constructor(
    readonly kind: "redirect" | "notFound",
    readonly url?: string,
  ) {
    super(kind === "redirect" ? `redirect: ${url}` : "notFound");
  }
}

export function redirect(url: string): never {
  throw new NavigationError("redirect", url);
}

export function permanentRedirect(url: string): never {
  throw new NavigationError("redirect", url);
}

export function notFound(): never {
  throw new NavigationError("notFound");
}

// Resolves to the redirect URL, or fails if `promise` didn't redirect.
export async function redirectOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof NavigationError && error.kind === "redirect") return error.url!;
    throw error;
  }
  throw new Error("Expected a redirect");
}

export async function expectNotFound(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof NavigationError && error.kind === "notFound") return;
    throw error;
  }
  throw new Error("Expected notFound()");
}
