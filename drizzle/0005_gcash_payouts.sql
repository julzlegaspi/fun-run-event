-- Payouts move from HitPay Transfers (bank beneficiaries) to manual GCash.
-- Bank accounts have no GCash number, so they go; events and payout history
-- are "on delete set null" and keep their account_label.
DELETE FROM "payout_accounts";--> statement-breakpoint
ALTER TABLE "payouts" DROP CONSTRAINT "payouts_hitpay_transfer_id_unique";--> statement-breakpoint
ALTER TABLE "payouts" ALTER COLUMN "status" SET DEFAULT 'paid';--> statement-breakpoint
ALTER TABLE "payout_accounts" DROP COLUMN "bank_code";--> statement-breakpoint
ALTER TABLE "payout_accounts" DROP COLUMN "bank_name";--> statement-breakpoint
ALTER TABLE "payout_accounts" DROP COLUMN "account_last4";--> statement-breakpoint
ALTER TABLE "payout_accounts" DROP COLUMN "hitpay_beneficiary_id";--> statement-breakpoint
ALTER TABLE "payouts" DROP COLUMN "hitpay_transfer_id";--> statement-breakpoint
ALTER TABLE "payout_accounts" ADD COLUMN "gcash_number" text NOT NULL;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "reference" text;--> statement-breakpoint
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_gcash_number_check" CHECK ("payout_accounts"."gcash_number" ~ '^09[0-9]{9}$');