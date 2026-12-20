import { api, type PlasmaHeating } from "../api/client";
import { wavelengthToRgb } from "./spectralColor";

export const heatingQuery = {
  queryKey: ["plasmaHeating"],
  queryFn: ({ signal }: { signal: AbortSignal }) => api.plasmaHeating({ signal }),
  staleTime: Infinity,
};

/** One temperature between the calculated ones: a straight line between the two neighbours. */
export type HeatingFrame = {
  ionized: number[];
  brightness: number;
  spectrum: number[];
  lines: number[];
};

export function frameAt(data: PlasmaHeating, kelvin: number): HeatingFrame {
  const steps = data.temperatures_k;
  const next = Math.max(1, steps.findIndex((value) => value >= kelvin));
  const part = Math.min(1, Math.max(0, (kelvin - steps[next - 1]) / (steps[next] - steps[next - 1])));
  // Between two different highest peaks the line would sag, so the result is scaled to its own peak again.
  const spectrum = data.spectra[next].map((value, index) => data.spectra[next - 1][index] * (1 - part) + value * part);
  const top = Math.max(...spectrum);
  const between = (from: number, to: number) => from + (to - from) * part;
  return {
    ionized: data.ionized[next].map((value, index) => between(data.ionized[next - 1][index], value)),
    brightness: between(data.brightness[next - 1], data.brightness[next]),
    spectrum: spectrum.map((value) => value / top),
    lines: data.lines.map((line) => between(line.brightness[next - 1], line.brightness[next])),
  };
}

export const kelvins = (value: number) => `${Math.round(value).toLocaleString("ru")}\u00a0K`;

/** The scene shows a hundred atoms, so one atom is one percent. */
export const ATOMS = 100;

export const lostOf = (share: number, atoms: number) => Math.round(share * atoms);

/** Name of the particle that gives the line: an atom, or an ion marked with a plus. */
export const particle = (line: { element: string; ion_stage: number }) => line.element + (line.ion_stage > 1 ? "⁺" : "");

/** The temperature at which a line is at its brightest, and whether it is the end of the range. */
export function bestAt(data: PlasmaHeating, index: number): { kelvin: number; atEnd: boolean } {
  const { brightness } = data.lines[index];
  const top = brightness.indexOf(Math.max(...brightness));
  return { kelvin: data.temperatures_k[top], atEnd: top === brightness.length - 1 };
}

/** The highest of the chosen lines in the spectrum itself. */
export function brightestLine(data: PlasmaHeating, spectrum: number[]): number {
  const height = (nm: number) => data.wavelength_nm.reduce((best, value, index) => Math.abs(value - nm) <= 1 ? Math.max(best, spectrum[index]) : best, 0);
  const heights = data.lines.map((line) => height(line.wavelength_nm));
  return heights.indexOf(Math.max(...heights));
}

/** Approximate colour of the whole glow: the colours of all wavelengths weighted by their light. */
export function glowColor(wavelengths: number[], spectrum: number[]): [number, number, number] {
  const sum = [0, 0, 0];
  wavelengths.forEach((nm, index) => wavelengthToRgb(nm).forEach((channel, c) => { sum[c] += channel * spectrum[index]; }));
  const top = Math.max(...sum, 1e-9);
  return sum.map((value) => Math.round((255 * value) / top)) as [number, number, number];
}

/** Everything a picture of one temperature needs. */
export function plasmaAt(data: PlasmaHeating, kelvin: number) {
  const frame = frameAt(data, kelvin);
  const perKind = ATOMS / data.elements.length;
  return {
    frame,
    color: glowColor(data.wavelength_nm, frame.spectrum),
    glow: Math.log(frame.brightness) / Math.log(data.brightness[data.brightness.length - 1]),
    lost: frame.ionized.reduce((sum, share) => sum + lostOf(share, perKind), 0),
    brightest: data.lines[brightestLine(data, frame.spectrum)],
  };
}
