import type { EvalCase } from "@churn/shared/eval-results";

/** Groups cases by category, keeping the order in which categories first appear. */
export function groupByCategory(cases: readonly EvalCase[]): [string, EvalCase[]][] {
  const groups = new Map<string, EvalCase[]>();
  for (const c of cases) {
    const list = groups.get(c.category);
    if (list) list.push(c);
    else groups.set(c.category, [c]);
  }
  return [...groups];
}

/** Per-case pass or fail grid. Each cell carries an icon and a text label, never color alone. */
export function CaseHeatmap({ cases }: { cases: readonly EvalCase[] }) {
  return (
    <div className="flex flex-col gap-3">
      {groupByCategory(cases).map(([category, list]) => {
        const passed = list.filter((c) => c.passed).length;
        return (
          <div key={category} className="grid grid-cols-[minmax(0,10rem)_1fr] items-start gap-3">
            <div>
              <p className="text-text">{category}</p>
              <p className="font-mono text-label text-text-2">
                {passed}/{list.length} passed
              </p>
            </div>
            <ul aria-label={`${category} cases`} className="flex flex-wrap gap-1">
              {list.map((c) => (
                <li
                  key={c.id}
                  title={c.note ? `${c.id}: ${c.note}` : c.id}
                  data-passed={c.passed}
                  className={`inline-flex h-6 items-center gap-1 rounded-tag border px-1.5 font-mono text-micro text-text ${
                    c.passed ? "border-good bg-surface" : "border-critical bg-raised"
                  }`}
                >
                  <span aria-hidden="true" className={c.passed ? "text-good" : "text-critical"}>
                    {c.passed ? "●" : "◆"}
                  </span>
                  <span>{c.id}</span>
                  <span className="sr-only">{c.passed ? "pass" : "fail"}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
