import type { Metadata } from "next";
import Link from "next/link";

import { PayoutAccountForm } from "@/components/dashboard/payout-forms";
import { BalancesTable, PayoutHistory } from "@/components/dashboard/payout-tables";
import { PageHeader } from "@/components/page-header";
import { getManagedEvents } from "@/db/queries/organizers";
import {
  defaultCommissionBps,
  getEventBalances,
  getPayoutAccount,
  getPayoutHistory,
} from "@/db/queries/payouts";
import { isAdmin } from "@/lib/dashboard";
import { formatGcashNumber, formatPercent } from "@/lib/payouts";
import { requireOrganizer } from "@/lib/session";

export const metadata: Metadata = {
  title: "Payouts",
  robots: { index: false },
};

const card = "rounded-xl border border-line bg-surface p-5 shadow-card sm:p-6";

export default async function PayoutsPage() {
  const { user } = await requireOrganizer("/dashboard/payouts");
  const eventIds = (await getManagedEvents(user)).map((e) => e.id);
  const [account, balances, history] = await Promise.all([
    getPayoutAccount(user.id),
    getEventBalances(eventIds),
    getPayoutHistory(eventIds),
  ]);

  return (
    <>
      <PageHeader eyebrow="Organizer" title="Payouts" crumb="Dashboard">
        <p>
          Fun Run collects registrations and sends your takings, less the
          platform commission (usually {formatPercent(defaultCommissionBps())}),
          to your GCash after race day.
        </p>
      </PageHeader>

      <div className="section container-page stack gap-6">
        {isAdmin(user) && (
          <div className="flex justify-end">
            <Link href="/dashboard/payouts/release" className="btn btn-secondary">
              Release payouts
            </Link>
          </div>
        )}

        <section className={card} aria-labelledby="account-heading">
          <h2 id="account-heading" className="mb-1 text-xl md:text-2xl">
            GCash account
          </h2>
          <p className="meta mb-5">
            {account
              ? `Payouts go to ${account.holderName} · ${formatGcashNumber(account.gcashNumber)}.`
              : "Add the GCash number your payouts should go to."}
          </p>
          <PayoutAccountForm
            holderName={account?.holderName}
            gcashNumber={account?.gcashNumber}
          />
        </section>

        <section className={card} aria-labelledby="balances-heading">
          <h2 id="balances-heading" className="mb-5 text-xl md:text-2xl">
            Balances
          </h2>
          <BalancesTable balances={balances} />
        </section>

        <section className={card} aria-labelledby="history-heading">
          <h2 id="history-heading" className="mb-5 text-xl md:text-2xl">
            Payout history
          </h2>
          <PayoutHistory payouts={history} />
        </section>
      </div>
    </>
  );
}
