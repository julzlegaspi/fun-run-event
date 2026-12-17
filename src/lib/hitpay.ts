import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

// HitPay payment requests (hosted checkout). Sandbox unless HITPAY_ENV is
// "production". Docs: https://docs.hitpayapp.com

const baseUrl =
  process.env.HITPAY_ENV === "production"
    ? "https://api.hit-pay.com"
    : "https://api.sandbox.hit-pay.com";

export type PaymentRequestStatus =
  | "pending"
  | "completed"
  | "failed"
  | "expired"
  | "canceled";

export type PaymentRequest = {
  id: string;
  url: string; // hosted checkout page
  status: PaymentRequestStatus;
  amount: string; // "1500.00"
  currency: string;
  reference_number: string | null;
  payments?: { id: string; status: string; amount: string }[];
};

// Public origin for HitPay's redirect and webhook URLs; same as Better Auth's.
export function siteUrl(path: string) {
  const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  return new URL(path, origin).toString();
}

// HitPay formats amounts as strings, sometimes with separators ("1,900.00").
export function parseAmount(amount: string | number | undefined) {
  return Number(String(amount ?? "").replace(/,/g, ""));
}

// HitPay refuses webhook URLs it can't reach (it rejects localhost outright),
// so local checkouts skip the webhook and rely on the order page reconciling.
export function webhookUrl() {
  const url = new URL(siteUrl("/api/webhooks/hitpay"));
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return local ? undefined : url.toString();
}

async function hitpay<T>(path: string, init?: RequestInit): Promise<T> {
  const apiKey = process.env.HITPAY_API_KEY;
  if (!apiKey) throw new Error("HITPAY_API_KEY is not set");

  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "X-BUSINESS-API-KEY": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...init?.headers,
    },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`HitPay ${res.status}: ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}

export function createPaymentRequest(input: {
  amount: number; // whole PHP
  referenceNumber: string;
  name: string;
  email: string;
  phone?: string;
  purpose: string;
  redirectUrl: string;
  webhookUrl?: string;
}) {
  return hitpay<PaymentRequest>("/v1/payment-requests", {
    method: "POST",
    body: JSON.stringify({
      amount: input.amount.toFixed(2),
      currency: "PHP",
      reference_number: input.referenceNumber,
      name: input.name,
      email: input.email,
      phone: input.phone,
      purpose: input.purpose.slice(0, 255),
      redirect_url: input.redirectUrl,
      webhook: input.webhookUrl,
      // Our own sweep expires pending orders a little after this.
      expires_after: "30 mins",
      send_email: true,
    }),
  });
}

export function getPaymentRequest(id: string) {
  return hitpay<PaymentRequest>(
    `/v1/payment-requests/${encodeURIComponent(id)}`,
  );
}

// HitPay signs the raw JSON body with HMAC-SHA256 using the webhook salt.
export function verifyWebhookSignature(rawBody: string, signature: string | null) {
  const salt = process.env.HITPAY_SALT;
  if (!salt || !signature) return false;
  const expected = createHmac("sha256", salt).update(rawBody).digest("hex");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
