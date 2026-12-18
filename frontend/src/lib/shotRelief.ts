import { spikeCeiling } from "../components/plotData";

/** Geometry of the 3D shot relief: one ridge per shot, orthographic, so equal heights stay equal. */

export type ReliefShot = { shotNumber: number; values: number[] };
export type ReliefRow = {
  shotNumber: number;
  /** Highest sample of each bin, kept with its own wavelength so a narrow line is never averaged away. */
  nm: Float64Array;
  value: Float64Array;
  /** True where the spectrometer has no samples between this vertex and the previous one. */
  gap: Uint8Array;
};
export type Relief = {
  rows: ReliefRow[];
  minNm: number;
  maxNm: number;
  ceiling: number;
  /** Wavelengths left out of the drawing with a lone artifact sample, see spikeCeiling. */
  hiddenNm?: [number, number];
};
export type ReliefView = {
  /** Degrees. Below 90 the rows never swap order, so drawing from back to front hides them correctly. */
  azimuth: number;
  elevation: number;
  width: number;
  height: number;
  root: boolean;
};

const DEPTH = 0.62;
export const AZIMUTH_LIMIT = 60;
export const ELEVATION_LIMITS = [12, 60] as const;

export function buildRelief(wavelengths: number[], shots: ReliefShot[], maxBins = 450): Relief | null {
  if (wavelengths.length < 2 || !shots.length) return null;
  const minNm = wavelengths[0];
  const maxNm = wavelengths[wavelengths.length - 1];
  if (!(maxNm > minNm)) return null;

  const starts: number[] = [];
  if (wavelengths.length <= maxBins) wavelengths.forEach((_, i) => starts.push(i));
  else {
    let last = -1;
    wavelengths.forEach((nm, i) => {
      const bin = Math.min(maxBins - 1, Math.floor(((nm - minNm) / (maxNm - minNm)) * maxBins));
      if (bin !== last) starts.push(i);
      last = bin;
    });
  }
  // Compared with the sampling on both sides: each ChemCam spectrometer has a step of its own.
  const step = (i: number) => (i > 0 && i < wavelengths.length ? wavelengths[i] - wavelengths[i - 1] : 0);
  const gap = Uint8Array.from(starts, (start, i) => (i > 0 && step(start) > 6 * Math.max(step(start - 1), step(start + 1)) ? 1 : 0));

  const rows = shots.map(({ shotNumber, values }) => {
    const nm = new Float64Array(starts.length);
    const value = new Float64Array(starts.length);
    starts.forEach((start, bin) => {
      let top = start;
      for (let i = start + 1; i < (starts[bin + 1] ?? wavelengths.length); i++) if (values[i] > values[top]) top = i;
      nm[bin] = wavelengths[top];
      value[bin] = values[top];
    });
    return { shotNumber, nm, value, gap };
  });

  // Same rule as the flat chart: a lone artifact sample must not flatten every real line.
  const highest = Array.from(starts, (_, bin) => Math.max(...rows.map((row) => row.value[bin])));
  const ceiling = spikeCeiling(highest);
  if (ceiling === undefined) return { rows, minNm, maxNm, ceiling: Math.max(...highest) };
  const spike = highest.indexOf(Math.max(...highest));
  const keep = (_: number, bin: number) => bin !== spike;
  return {
    rows: rows.map((row) => ({ ...row, nm: row.nm.filter(keep), value: row.value.filter(keep), gap: row.gap.filter(keep) })),
    minNm,
    maxNm,
    ceiling,
    hiddenNm: [wavelengths[starts[spike]], wavelengths[(starts[spike + 1] ?? wavelengths.length) - 1]],
  };
}

/** Row height from 0 to 1. Negative background is drawn on the floor; its value stays in the tooltip. */
export function reliefHeight(value: number, ceiling: number, root: boolean): number {
  if (!(ceiling > 0)) return 0;
  const share = Math.min(1, Math.max(0, value / ceiling));
  return root ? Math.sqrt(share) : share;
}

export function reliefProjection(relief: Relief, view: ReliefView) {
  const a = (view.azimuth * Math.PI) / 180;
  const e = (view.elevation * Math.PI) / 180;
  const lift = view.height * 0.5 * Math.cos(e);
  const floorHeight = 2 * (Math.abs(Math.sin(a)) + DEPTH * Math.cos(a)) * Math.sin(e);
  const scale = Math.min(
    (view.width / 2 - 44) / Math.hypot(1, DEPTH),
    (view.height - 72 - lift) / floorHeight,
  );
  const cx = view.width / 2 - 8;
  const cy = (view.height + lift) / 2 - 6;
  const span = relief.maxNm - relief.minNm;
  const last = Math.max(1, relief.rows.length - 1);
  // The first shot is nearest to the viewer.
  const depthOf = (row: number) => -DEPTH + (2 * DEPTH * row) / last;

  return {
    x: (nm: number, row: number) =>
      cx + scale * ((2 * (nm - relief.minNm) / span - 1) * Math.cos(a) + depthOf(row) * Math.sin(a)),
    floor: (nm: number, row: number) =>
      cy - scale * (depthOf(row) * Math.cos(a) - (2 * (nm - relief.minNm) / span - 1) * Math.sin(a)) * Math.sin(e),
    nmAt: (x: number, row: number) =>
      relief.minNm + (span * ((x - cx - scale * depthOf(row) * Math.sin(a)) / (scale * Math.cos(a)) + 1)) / 2,
    lift,
  };
}

/** The front-most ridge under the pointer, so a hidden peak can never be read by mistake. */
export function pickRelief(relief: Relief, view: ReliefView, x: number, y: number): { row: number; vertex: number } | null {
  const p = reliefProjection(relief, view);
  for (let r = 0; r < relief.rows.length; r++) {
    const { nm, value, gap } = relief.rows[r];
    const target = p.nmAt(x, r);
    if (target < nm[0] || target > nm[nm.length - 1]) continue;
    let low = 0;
    let high = nm.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (nm[middle] <= target) low = middle;
      else high = middle;
    }
    if (gap[high]) continue;
    const vertex = target - nm[low] <= nm[high] - target ? low : high;
    const floor = p.floor(nm[vertex], r);
    const top = floor - p.lift * reliefHeight(value[vertex], relief.ceiling, view.root);
    if (y >= top - 4 && y <= floor + 2) return { row: r, vertex };
  }
  return null;
}
