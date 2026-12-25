const g = (xs: number[], i: number): number => xs[i] ?? 0;

/** Average precision (step-wise area under the precision-recall curve); ties share one threshold. */
export function aucPr(scores: number[], labels: boolean[]): number {
  const positives = labels.filter(Boolean).length;
  if (positives === 0) return 0;
  const order = scores.map((s, i) => i).sort((a, b) => g(scores, b) - g(scores, a));
  let tp = 0;
  let seen = 0;
  let ap = 0;
  for (let i = 0; i < order.length;) {
    let j = i;
    let groupPos = 0;
    while (j < order.length && g(scores, g(order, j)) === g(scores, g(order, i))) {
      if (labels[g(order, j)]) groupPos++;
      j++;
    }
    tp += groupPos;
    seen += j - i;
    ap += (groupPos / positives) * (tp / seen);
    i = j;
  }
  return ap;
}

/**
 * Precision in the top 10% (ceil) of scores divided by the overall positive rate. When equal scores
 * straddle the cut, the open places count at that group's average, not in row order.
 */
export function liftAtTopDecile(scores: number[], labels: boolean[]): number {
  const n = scores.length;
  const base = labels.filter(Boolean).length / n;
  if (n === 0 || base === 0) return 0;
  const k = Math.ceil(n * 0.1);
  const cut = g(
    [...scores].sort((a, b) => b - a),
    k - 1,
  );
  let above = 0;
  let aboveHits = 0;
  let tied = 0;
  let tiedHits = 0;
  scores.forEach((s, i) => {
    const hit = labels[i] ? 1 : 0;
    if (s > cut) {
      above++;
      aboveHits += hit;
    } else if (s === cut) {
      tied++;
      tiedHits += hit;
    }
  });
  return (aboveHits + ((k - above) * tiedHits) / tied) / k / base;
}

/** Expected calibration error over equal-width probability bins. */
export function expectedCalibrationError(probs: number[], labels: boolean[], bins = 10): number {
  const n = probs.length;
  const sumP = new Array<number>(bins).fill(0);
  const sumY = new Array<number>(bins).fill(0);
  const count = new Array<number>(bins).fill(0);
  probs.forEach((p, i) => {
    const b = Math.min(Math.floor(p * bins), bins - 1);
    sumP[b] = g(sumP, b) + p;
    sumY[b] = g(sumY, b) + (labels[i] ? 1 : 0);
    count[b] = g(count, b) + 1;
  });
  let ece = 0;
  for (let b = 0; b < bins; b++) {
    const c = g(count, b);
    if (c > 0) ece += (c / n) * Math.abs(g(sumY, b) / c - g(sumP, b) / c);
  }
  return ece;
}
