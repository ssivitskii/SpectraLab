/** Display-only min/max envelope: preserves narrow peaks and their original x values. */
export function displaySeries(
  x: number[],
  y: number[],
  maxPoints = 4000,
): { x: number[]; y: number[] } {
  if (x.length <= maxPoints) return { x, y };
  const output = new Set<number>([0, x.length - 1]);
  const bucket = Math.ceil((x.length - 2) / Math.floor((maxPoints - 2) / 2));
  for (let start = 1; start < x.length - 1; start += bucket) {
    let low = start,
      high = start;
    for (
      let index = start + 1;
      index < Math.min(start + bucket, x.length - 1);
      index++
    ) {
      if (y[index] < y[low]) low = index;
      if (y[index] > y[high]) high = index;
    }
    output.add(low);
    output.add(high);
  }
  const indexes = [...output].sort((a, b) => a - b);
  return { x: indexes.map((i) => x[i]), y: indexes.map((i) => y[i]) };
}

/** A sample this many times above every other sample is an isolated artifact, not a line. */
export const SPIKE_RATIO = 20;

/**
 * Upper display limit that ignores one isolated sample towering over all others, such as
 * the first pixel of ChemCam CCS spectra (40–2500× the brightest line). A resolved emission
 * line has a neighbour above 1/20 of its peak, so it is never cut. Returns the second-highest
 * value, or undefined when the highest sample is not such an outlier.
 */
export function spikeCeiling(values: ArrayLike<number>): number | undefined {
  let first = -Infinity, second = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (!Number.isFinite(value)) continue;
    if (value > first) [first, second] = [value, first];
    else if (value > second) second = value;
  }
  return second > 0 && first > SPIKE_RATIO * second ? second : undefined;
}

/**
 * Explicit axis bounds from the lowest plotted value to the ceiling, padded like Plotly's
 * autorange. Both bounds are needed: Plotly's own lower bound still reacts to the outlier.
 */
export function ceilingAxisRange(lowest: number, ceiling: number): [number, number] {
  const pad = 0.06 * (ceiling - lowest);
  return [lowest - pad, ceiling + pad];
}
