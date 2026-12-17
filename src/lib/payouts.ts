// Organizer payout types and helpers shared by server and client components.
// Like src/lib/events.ts, this module must never import "@/db".
//
// Registrations are paid into the platform's HitPay account. After an event,
// an admin sends the organizer's share (paid orders minus the commission
// snapshotted on each order) to their GCash by hand, then records it here
// with the GCash reference number.

export const PAYOUT_STATUSES = [
  "processing",
  "paid",
  "failed",
  "canceled",
] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

// Commission rates are basis points: 500 = 5%. Capped by a check constraint.
export const MAX_COMMISSION_BPS = 5000;

// Whole pesos, like every other amount. Free orders pay no commission.
export function commissionFor(total: number, bps: number) {
  return Math.round((total * bps) / 10_000);
}

export function formatPercent(bps: number) {
  return `${(bps / 100).toLocaleString("en-PH", { maximumFractionDigits: 2 })}%`;
}

// "5" or "2.5" (percent) to basis points; undefined if out of range.
export function parsePercent(value: string) {
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(value)) return undefined;
  const bps = Math.round(Number(value) * 100);
  return bps <= MAX_COMMISSION_BPS ? bps : undefined;
}

// Any common way of writing a PH mobile number ("0917 123 4567",
// "+63 917-123-4567", "9171234567") as "09171234567"; undefined otherwise.
export function normalizeGcashNumber(input: string) {
  const digits = input.trim().replace(/[\s()-]/g, "");
  const match = digits.match(/^(?:\+?63|0)?(9\d{9})$/);
  return match ? `0${match[1]}` : undefined;
}

// "09171234567" -> "0917 123 4567".
export function formatGcashNumber(number: string) {
  return `${number.slice(0, 4)} ${number.slice(4, 7)} ${number.slice(7)}`;
}

// Masked: the event form shows co-organizers' accounts to each other.
export type PayoutAccount = {
  id: string;
  holderName: string;
  gcashLast4: string;
};

export function payoutAccountLabel(account: PayoutAccount) {
  return `${account.holderName} · GCash ••${account.gcashLast4}`;
}

// One event's takings and what's still owed to its organizer.
export type EventBalance = {
  eventId: string;
  slug: string;
  title: string;
  startsAt: string; // ISO 8601
  gross: number; // paid orders
  commission: number;
  net: number; // gross - commission
  paidOut: number; // payouts recorded as paid
  balance: number; // net - paidOut
  payoutAccount?: PayoutAccount;
  gcashNumber?: string; // full number, for the admin sending the money
  ended: boolean;
  available: boolean; // admins can release it now
};

export type PayoutRow = {
  id: string;
  eventTitle: string;
  amount: number;
  status: PayoutStatus;
  account: string; // payoutAccountLabel at the time of the payout
  reference?: string; // GCash reference number
  createdAt: string;
  paidAt?: string;
};

export const payoutStatusLabel: Record<PayoutStatus, string> = {
  processing: "Processing",
  paid: "Paid",
  failed: "Failed",
  canceled: "Undone",
};

export const payoutStatusBadge: Record<PayoutStatus, string> = {
  processing: "badge-warning",
  paid: "badge-success",
  failed: "badge-danger",
  canceled: "",
};
