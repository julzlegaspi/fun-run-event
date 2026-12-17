import { describe, expect, it, vi } from "vitest";

import {
  createPaymentRequest,
  getPaymentRequest,
  parseAmount,
  siteUrl,
  verifyWebhookSignature,
  webhookUrl,
} from "@/lib/hitpay";

import { hitpay, paymentRequest, signJson } from "../helpers/hitpay";

describe("helpers", () => {
  it("parses HitPay amount strings", () => {
    expect(parseAmount("1,900.00")).toBe(1900);
    expect(parseAmount("1500.00")).toBe(1500);
    expect(parseAmount(250)).toBe(250);
    expect(parseAmount(undefined)).toBe(0);
  });

  it("builds absolute URLs from BETTER_AUTH_URL", () => {
    expect(siteUrl("/orders/1")).toBe("https://fun.test/orders/1");
  });

  it("skips the webhook URL on localhost, which HitPay rejects", () => {
    expect(webhookUrl()).toBe("https://fun.test/api/webhooks/hitpay");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    expect(webhookUrl()).toBeUndefined();
    vi.stubEnv("BETTER_AUTH_URL", "http://127.0.0.1:3000");
    expect(webhookUrl()).toBeUndefined();
  });
});

describe("verifyWebhookSignature", () => {
  const body = JSON.stringify({ id: "pr_1", status: "completed" });

  it("accepts the HMAC of the raw body", () => {
    expect(verifyWebhookSignature(body, signJson(body))).toBe(true);
  });

  it("rejects wrong, missing or truncated signatures", () => {
    expect(verifyWebhookSignature(body, signJson(body + " "))).toBe(false);
    expect(verifyWebhookSignature(body, null)).toBe(false);
    expect(verifyWebhookSignature(body, signJson(body).slice(0, 10))).toBe(false);
  });

  it("rejects everything when no salt is configured", () => {
    const signature = signJson(body);
    vi.stubEnv("HITPAY_SALT", "");
    expect(verifyWebhookSignature(body, signature)).toBe(false);
  });
});

describe("API calls", () => {
  it("creates payment requests on the sandbox with the API key", async () => {
    hitpay.on("POST", "/v1/payment-requests", { body: paymentRequest() });
    const result = await createPaymentRequest({
      amount: 1500,
      referenceNumber: "order-1",
      name: "Ana",
      email: "ana@example.com",
      purpose: "x".repeat(300),
      redirectUrl: "https://fun.test/orders/order-1",
    });

    expect(result.id).toBe("pr_1");
    const [request] = hitpay.requests;
    expect(request.headers["x-business-api-key"]).toBe("test-key");
    expect(request.body).toMatchObject({
      amount: "1500.00",
      currency: "PHP",
      reference_number: "order-1",
      redirect_url: "https://fun.test/orders/order-1",
    });
    expect((request.body as { purpose: string }).purpose).toHaveLength(255);
  });

  it("uses the sandbox host unless HITPAY_ENV is production", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      return Response.json(paymentRequest());
    });
    await getPaymentRequest("pr/1");
    expect(calls[0]).toBe("https://api.sandbox.hit-pay.com/v1/payment-requests/pr%2F1");
  });

  it("throws on HTTP errors", async () => {
    hitpay.on("GET", "/v1/payment-requests/pr_1", { status: 500, body: { message: "boom" } });
    await expect(getPaymentRequest("pr_1")).rejects.toThrow(/HitPay 500/);
  });

  it("refuses to call HitPay without an API key", async () => {
    vi.stubEnv("HITPAY_API_KEY", "");
    await expect(getPaymentRequest("pr_1")).rejects.toThrow(/HITPAY_API_KEY/);
    expect(hitpay.requests).toHaveLength(0);
  });
});
