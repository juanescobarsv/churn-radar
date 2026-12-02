import { CURATED_QUESTIONS } from "@churn/ai/record/curated";
import { isPublicDemo } from "@/server/env";
import { AskClient } from "@/features/ask/AskClient";

export const metadata = { title: "Ask your data" };

export default function AskPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-h2 font-semibold">Ask your data</h1>
      <p className="max-w-prose text-text-2">
        Questions run through typed tools on a read-only role. The model never writes SQL that runs
        as written, and ticket text is treated as data. All data is synthetic.
      </p>
      <AskClient questions={CURATED_QUESTIONS} demo={isPublicDemo()} />
    </div>
  );
}
