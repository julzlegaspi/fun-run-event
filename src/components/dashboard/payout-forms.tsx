"use client";

import { useActionState } from "react";

import {
  releasePayoutAction,
  savePayoutAccountAction,
} from "@/app/dashboard/payouts/actions";
import { SubmitButton } from "@/components/auth/auth-form";
import { FormAlert, FormField } from "@/components/dashboard/form-field";
import { formatRevenue } from "@/lib/dashboard";

export function PayoutAccountForm({
  holderName,
  gcashNumber,
}: {
  holderName?: string;
  gcashNumber?: string;
}) {
  const [state, formAction] = useActionState(savePayoutAccountAction, {});
  return (
    <form action={formAction} className="stack gap-4" noValidate>
      <FormAlert state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          name="holderName"
          label="GCash account name"
          autoComplete="name"
          hint="As registered in GCash."
          state={state}
          defaultValue={holderName}
        />
        <FormField
          name="gcashNumber"
          label="GCash number"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="0917 123 4567"
          state={state}
          defaultValue={gcashNumber}
        />
      </div>
      <div>
        <SubmitButton className="btn btn-primary" pendingLabel="Saving…">
          {gcashNumber ? "Update GCash account" : "Save GCash account"}
        </SubmitButton>
      </div>
    </form>
  );
}

// For admins, after sending the amount in GCash.
export function ReleasePayoutForm({
  eventId,
  amount,
}: {
  eventId: string;
  amount: number;
}) {
  const [state, formAction] = useActionState(releasePayoutAction, {});
  return (
    <form action={formAction} className="stack items-end gap-2">
      <input type="hidden" name="eventId" value={eventId} />
      <label className="sr-only" htmlFor={`reference-${eventId}`}>
        GCash reference number
      </label>
      <input
        id={`reference-${eventId}`}
        name="reference"
        className="input min-h-9 w-40"
        placeholder="GCash ref no."
        autoComplete="off"
        maxLength={40}
      />
      <SubmitButton className="btn btn-primary btn-sm" pendingLabel="Saving…">
        Mark {formatRevenue(amount)} paid
      </SubmitButton>
      {state.error && (
        <p role="alert" className="text-xs text-danger">
          {state.error}
        </p>
      )}
    </form>
  );
}
