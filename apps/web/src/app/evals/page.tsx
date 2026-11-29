import { EvalResults } from "@churn/shared/eval-results";
import latest from "@/features/evals/latest.json";
import { EvalsView } from "@/features/evals/EvalsView";

export const metadata = { title: "Evals" };

export default function EvalsPage() {
  const results = EvalResults.parse(latest);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-h2 font-semibold">Evals</h1>
      <EvalsView results={results} />
    </div>
  );
}
