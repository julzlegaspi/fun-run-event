import { createHmac } from "node:crypto";

// A fake HitPay API behind the global fetch (installed in tests/setup.ts).
// Register responses with `hitpay.on("POST", "/v1/payment-requests", ...)`;
// unmatched calls answer 404 and every call is recorded in `requests`.

type Reply = { status?: number; body?: unknown } | Error;
type Handler = Reply | ((request: RecordedRequest) => Reply);

export type RecordedRequest = {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
};

const routes = new Map<string, Handler[]>();
const requests: RecordedRequest[] = [];

export const hitpay = {
  requests,

  // Handlers are used once each, in order; the last one repeats.
  on(method: string, path: string, ...handlers: Handler[]) {
    routes.set(`${method} ${path}`, handlers);
  },

  reset() {
    routes.clear();
    requests.length = 0;
  },

  async fetch(input: string | URL | Request, init?: RequestInit) {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
    );
    const method = init?.method ?? "GET";
    const raw = typeof init?.body === "string" ? init.body : undefined;
    const request: RecordedRequest = {
      method,
      path: url.pathname,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: raw ? JSON.parse(raw) : undefined,
    };
    requests.push(request);

    const handlers = routes.get(`${method} ${url.pathname}`);
    if (!handlers?.length) {
      return new Response(`No fake HitPay route for ${method} ${url.pathname}`, {
        status: 404,
      });
    }
    const handler = handlers.length > 1 ? handlers.shift()! : handlers[0];
    const reply = typeof handler === "function" ? handler(request) : handler;
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body ?? {}), {
      status: reply.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  },
};

function salt() {
  return process.env.HITPAY_SALT!;
}

// `Hitpay-Signature` for a JSON webhook body.
export function signJson(raw: string) {
  return createHmac("sha256", salt()).update(raw).digest("hex");
}

// Form webhook body with its `hmac` field.
export function signForm(fields: Record<string, string>) {
  const source = Object.keys(fields)
    .sort()
    .map((key) => `${key}${fields[key]}`)
    .join("");
  const hmac = createHmac("sha256", salt()).update(source).digest("hex");
  return new URLSearchParams({ ...fields, hmac }).toString();
}

export function paymentRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: "pr_1",
    url: "https://securecheckout.sandbox.hit-pay.com/pr_1",
    status: "pending",
    amount: "1500.00",
    currency: "PHP",
    reference_number: null,
    payments: [],
    ...overrides,
  };
}
