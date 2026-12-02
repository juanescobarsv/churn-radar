import { isPublicDemo } from "@/server/env";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { DetailSkeleton } from "@/components/shell/PageSkeletons";
import { parseAccountId } from "@/features/accounts/account-id";
import { listActions } from "@/features/actions/server";
import { AccountView } from "@/features/accounts/AccountView";
import { RECORDED_ACCOUNTS, accountExists, loadAccountPage } from "@/features/accounts/server";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/accounts/[id]">) {
  const { id } = await params;
  return { title: parseAccountId(id) === null ? "Account" : `Account #${id}` };
}

async function AccountContent({ id }: { id: number }) {
  const data = await loadAccountPage(id);
  if (!data) notFound();
  const actions = await listActions({ accountId: id });
  return (
    <AccountView
      data={data}
      recordedAccounts={RECORDED_ACCOUNTS}
      actions={actions}
      demo={isPublicDemo()}
    />
  );
}

// The cheap checks run before the first Suspense boundary, so an unknown account still answers
// 404 (a streamed response is always 200); the heavy load streams behind the skeleton.
export default async function AccountPage({ params }: PageProps<"/accounts/[id]">) {
  const id = parseAccountId((await params).id);
  if (id === null || !(await accountExists(id))) notFound();
  return (
    <Suspense fallback={<DetailSkeleton label="Loading the account" />}>
      <AccountContent id={id} />
    </Suspense>
  );
}
