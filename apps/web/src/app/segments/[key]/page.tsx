import { Segment } from "@churn/shared/domain";
import { notFound } from "next/navigation";
import { isPublicDemo } from "@/server/env";
import { Suspense } from "react";
import { DetailSkeleton } from "@/components/shell/PageSkeletons";
import { RECORDED_ACCOUNTS, RECORDED_SEGMENTS, loadSegmentPage } from "@/features/accounts/server";
import { SegmentView } from "@/features/accounts/SegmentView";
import { segmentLabel } from "@/features/dashboard/format";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/segments/[key]">) {
  const parsed = Segment.safeParse((await params).key);
  return { title: parsed.success ? `${segmentLabel(parsed.data)} segment` : "Segment" };
}

async function SegmentContent({ segment }: { segment: Segment }) {
  const data = await loadSegmentPage(segment);
  if (!data) notFound();
  return (
    <SegmentView
      data={data}
      recordedAccounts={RECORDED_ACCOUNTS}
      hasRecording={RECORDED_SEGMENTS.includes(segment)}
      demo={isPublicDemo()}
    />
  );
}

export default async function SegmentPage({ params }: PageProps<"/segments/[key]">) {
  // The key is a closed enum: the 404 status needs no database round trip and comes before streaming.
  const parsed = Segment.safeParse((await params).key);
  if (!parsed.success) notFound();
  return (
    <Suspense fallback={<DetailSkeleton label="Loading the segment" />}>
      <SegmentContent segment={parsed.data} />
    </Suspense>
  );
}
