"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";

import {
  cancelPayout,
  claimUnassignedEvents,
  PayoutError,
  recordPayout,
  savePayoutAccount,
} from "@/db/queries/payouts";
import { field } from "@/lib/auth-form";
import { isAdmin, type DashboardFormState } from "@/lib/dashboard";
import { normalizeGcashNumber } from "@/lib/payouts";
import { requireOrganizer, requireSession } from "@/lib/session";

export async function savePayoutAccountAction(
  _prev: DashboardFormState,
  formData: FormData,
): Promise<DashboardFormState> {
  const { user } = await requireOrganizer("/dashboard/payouts");
  const values = {
    holderName: field(formData, "holderName"),
    gcashNumber: field(formData, "gcashNumber"),
  };
  const gcashNumber = normalizeGcashNumber(values.gcashNumber);

  const fieldErrors: Record<string, string> = {};
  if (!values.holderName) fieldErrors.holderName = "Enter the name on your GCash account.";
  if (!gcashNumber) fieldErrors.gcashNumber = "Enter a GCash mobile number, e.g. 0917 123 4567.";
  if (!values.holderName || !gcashNumber) {
    return { error: "Check the highlighted fields.", fieldErrors, values };
  }

  await savePayoutAccount(user.id, { holderName: values.holderName, gcashNumber });
  await claimUnassignedEvents(user.id);
  revalidatePath("/dashboard", "layout");
  return { success: "GCash account saved." };
}

// The admin has already sent the money in GCash; this records it.
export async function releasePayoutAction(
  _prev: DashboardFormState,
  formData: FormData,
): Promise<DashboardFormState> {
  const { user } = await requireSession("/dashboard/payouts/release");
  if (!isAdmin(user)) notFound();

  const reference = field(formData, "reference").replace(/\s+/g, " ");
  if (!/^[\w -]{0,40}$/.test(reference)) {
    return { error: "Enter the GCash reference number as shown on the receipt." };
  }
  try {
    await recordPayout(field(formData, "eventId"), user.id, reference || undefined);
  } catch (error) {
    if (!(error instanceof PayoutError)) throw error;
    revalidatePath("/dashboard", "layout");
    return { error: error.message };
  }
  revalidatePath("/dashboard", "layout");
  return { success: "Payout recorded." };
}

export async function cancelPayoutAction(formData: FormData) {
  const { user } = await requireSession("/dashboard/payouts/release");
  if (!isAdmin(user)) notFound();
  await cancelPayout(field(formData, "payoutId"));
  revalidatePath("/dashboard", "layout");
}
