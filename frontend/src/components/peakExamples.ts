import type { Prediction, Spectrum } from "../api/client";

type MatchedLine = Prediction["matched_reference_lines"][number];

export type PeakExample = {
  line: MatchedLine;
  index: number;
  intensity: number;
};

const elementColors: Record<string, string> = {
  H: "#9db6ff",
  He: "#e5a5d6",
  Na: "#edc485",
  Mg: "#85dfe4",
  Ca: "#f2a5a5",
  Fe: "#97d9bb",
};

export function elementColor(symbol: string) {
  return elementColors[symbol] ?? "#e4edf1";
}

export type PeakSelection = { symbol: string; lineIndex?: number };

export type ElementPeaks = {
  lines: PeakExample[];
  strongest: PeakExample;
};

export function groupMeasuredPeaks(spectrum: Spectrum, prediction?: Prediction) {
  const groups = new Map<string, ElementPeaks>();
  if (!prediction?.matched_reference_lines.length) return groups;
  const detected = new Set(prediction.detected_elements);
  const samples = new Map(spectrum.wavelength_nm.map((nm, index) => [nm, index]));
  for (const line of prediction.matched_reference_lines) {
    if (!detected.has(line.element)) continue;
    const index = samples.get(line.observed_peak_nm);
    if (index === undefined) continue;
    const peak = { line, index, intensity: spectrum.intensity[index] };
    const group = groups.get(line.element);
    if (!group) {
      groups.set(line.element, { lines: [peak], strongest: peak });
      continue;
    }
    group.lines.push(peak);
    const best = group.strongest;
    if (peak.intensity > best.intensity ||
        (peak.intensity === best.intensity && line.delta_nm < best.line.delta_nm)) {
      group.strongest = peak;
    }
  }
  for (const group of groups.values()) {
    group.lines.sort((a, b) => a.line.wavelength_nm - b.line.wavelength_nm);
  }
  return groups;
}

export function peakWindow(spectrum: Spectrum, example: PeakExample): [number, number] {
  const x = spectrum.wavelength_nm;
  const { index, line } = example;
  const center = line.observed_peak_nm;
  const step = Math.max(center - (x[index - 1] ?? center), (x[index + 1] ?? center) - center);
  const halfWidth = Math.max(2, 6 * step, 2 * line.delta_nm);
  return [Math.max(x[0], center - halfWidth), Math.min(x[x.length - 1], center + halfWidth)];
}
