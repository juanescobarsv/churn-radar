import { RECORDED_ACCOUNTS, RECORDED_SEGMENTS, loadSegmentPage } from "@/features/accounts/server";
import { SegmentView } from "@/features/accounts/SegmentView";
import { Segment } from "@churn/shared/domain";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function SegmentPage({ params }: PageProps<"/segments/[key]">) {
  const { key: raw } = await params;
  const parsed = Segment.safeParse(raw);
  if (!parsed.success) notFound();
  const data = await loadSegmentPage(parsed.data);
  if (!data) notFound();
  return (
    <SegmentView
      data={data}
      recordedAccounts={RECORDED_ACCOUNTS}
      hasRecording={RECORDED_SEGMENTS.includes(parsed.data)}
    />
  );
}
