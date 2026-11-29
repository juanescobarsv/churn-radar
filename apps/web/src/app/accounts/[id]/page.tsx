import { AccountView } from "@/features/accounts/AccountView";
import { RECORDED_ACCOUNTS, loadAccountPage } from "@/features/accounts/server";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

const MAX_INT4 = 2_147_483_647;

export default async function AccountPage({ params }: PageProps<"/accounts/[id]">) {
  const { id: raw } = await params;
  if (!/^\d{1,10}$/.test(raw)) notFound();
  const id = Number(raw);
  if (id < 1 || id > MAX_INT4) notFound();
  const data = await loadAccountPage(id);
  if (!data) notFound();
  return <AccountView data={data} recordedAccounts={RECORDED_ACCOUNTS} />;
}
