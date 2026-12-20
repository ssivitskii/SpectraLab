import { parseSeriesCsvPreview } from "../api/client";
import type { SceneDraw } from "../components/sceneClock";
import { loadRealSample } from "./realSample";
import { wavelengthToCss } from "./spectralColor";

/** The measured shots of the example and the spectrum the composition model receives, thinned out for drawing. */
export type SampleSpectrum = {
  nm: number[];
  /** True where the spectrometers leave a gap before this point. */
  gap: boolean[];
  /** Heights from 0 to 1, square root of intensity. */
  shots: number[][];
  median: number[];
  /** Every spectrometer range is divided by its own sum, as the model does. */
  model: number[];
  ranges: [number, number][];
};

const BINS = 800;
const CLEANING = 5;
/** Edge pixels of the detector, hundreds of times brighter than any line. The model sees them, the picture does not. */
const EDGE = 2;

const middle = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};

export function buildSampleSpectrum(wavelengths: number[], shots: { shotNumber: number; values: number[] }[]): SampleSpectrum {
  const kept = shots.filter(({ shotNumber }) => shotNumber > CLEANING);
  const median = wavelengths.map((_, index) => middle(kept.map(({ values }) => values[index])));
  const starts = [0];
  for (let i = 1; i < wavelengths.length; i++) if (wavelengths[i] - wavelengths[i - 1] > 2) starts.push(i);
  const bounds = starts.map((start, index) => [start, starts[index + 1] ?? wavelengths.length] as const);
  const model = new Array<number>(wavelengths.length).fill(0);
  for (const [from, to] of bounds) {
    let total = 0;
    for (let i = from; i < to; i++) total += Math.max(0, median[i]);
    if (total > 0) for (let i = from; i < to; i++) model[i] = median[i] / total;
  }

  // The highest sample of every bin: a narrow line must not disappear between two pixels of the screen.
  const bins: number[][] = [];
  const gap: boolean[] = [];
  const size = Math.ceil(wavelengths.length / BINS);
  for (const [from, to] of bounds) {
    const first = from === 0 ? Math.min(EDGE, to - 1) : from;
    for (let i = first; i < to; i += size) {
      gap.push(i === first && from !== 0);
      bins.push(Array.from({ length: Math.min(to, i + size) - i }, (_, k) => i + k));
    }
  }
  const thin = (values: number[]) => bins.map((bin) => Math.max(0, ...bin.map((index) => values[index])));
  const scaled = (values: number[], top: number) => values.map((value) => Math.sqrt(Math.min(1, value / top)));
  const thinShots = shots.map(({ values }) => thin(values));
  const brightest = Math.max(...thinShots.flat()) || 1;
  const thinModel = thin(model);
  return {
    nm: bins.map((bin) => wavelengths[bin[0]]),
    gap,
    shots: thinShots.map((values) => scaled(values, brightest)),
    median: scaled(thin(median), brightest),
    model: scaled(thinModel, Math.max(...thinModel) || 1),
    ranges: bounds.map(([from, to]) => [wavelengths[from], wavelengths[to - 1]]),
  };
}

export const sampleSpectrumQuery = {
  queryKey: ["sample-spectrum"],
  queryFn: async () => {
    const { previewWavelengths, previewShots } = parseSeriesCsvPreview(await (await loadRealSample()).text());
    return buildSampleSpectrum(previewWavelengths, previewShots);
  },
  staleTime: Infinity,
  retry: false,
};

const INK = "#e4edf1";
const MUTED = "#a7b8c2";
const ACCENT = "103, 213, 219";
const WARM = "237, 196, 133";
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const part = (time: number, from: number, to: number) => clamp((time - from) / (to - from));
const ease = (value: number) => 1 - (1 - value) ** 3;
const decimal = new Intl.NumberFormat("ru");

function frame(context: CanvasRenderingContext2D, data: SampleSpectrum, width: number, height: number, font: string) {
  const text = Math.min(24, Math.max(12, width / 80));
  const floor = height - text * 2;
  const top = text * 2.6;
  const [from, to] = [data.nm[0], data.nm[data.nm.length - 1]];
  const x = (nm: number) => 8 + ((nm - from) / (to - from)) * (width - 16);
  const y = (value: number) => floor - value * (floor - top);
  const label = (value: string, px: number, py: number, color = MUTED, align: CanvasTextAlign = "center", scale = 1, weight = 400) => {
    context.font = `${weight} ${text * scale}px ${font}`;
    context.textAlign = align;
    context.fillStyle = color;
    context.fillText(value, px, py);
  };
  context.clearRect(0, 0, width, height);
  context.lineJoin = "round";
  for (const nm of [300, 400, 500, 600, 700, 800, 900]) label(nm === 900 ? "900 нм" : String(nm), Math.min(x(nm), width - text * 2), floor + text * 1.5);
  // Between the spectrometers nothing was measured.
  context.fillStyle = "rgba(228, 237, 241, .05)";
  for (let i = 1; i < data.ranges.length; i++) context.fillRect(x(data.ranges[i - 1][1]), top, x(data.ranges[i][0]) - x(data.ranges[i - 1][1]), floor - top);
  const trace = (value: (index: number) => number, until = Infinity) => {
    const path = new Path2D();
    for (let i = 0; i < data.nm.length && data.nm[i] <= until; i++) {
      if (i === 0 || data.gap[i]) path.moveTo(x(data.nm[i]), y(value(i)));
      else path.lineTo(x(data.nm[i]), y(value(i)));
    }
    return path;
  };
  return { text, floor, top, x, y, label, trace };
}

/** Peaks for the question marks: the highest ones, apart from each other. */
function questionPeaks({ nm, median }: SampleSpectrum) {
  const order = nm.map((_, index) => index).sort((a, b) => median[b] - median[a]);
  const chosen: number[] = [];
  for (const index of order) if (chosen.length < 9 && chosen.every((other) => Math.abs(nm[other] - nm[index]) > 34)) chosen.push(index);
  return chosen.sort((a, b) => a - b);
}

export const UNKNOWN_ENDS = [2.6, 4.2] as const;
export const drawUnknown = (data: SampleSpectrum): SceneDraw => {
  const marks = questionPeaks(data);
  return (context, width, height, time, font) => {
    const { text, floor, x, y, label, trace } = frame(context, data, width, height, font);
    const [from, to] = [data.nm[0], data.nm[data.nm.length - 1]];
    const head = from + (to - from) * ease(part(time, 0, UNKNOWN_ENDS[0]));
    const colors = context.createLinearGradient(x(from), 0, x(to), 0);
    for (let i = 0; i <= 60; i++) colors.addColorStop(i / 60, wavelengthToCss(from + ((to - from) * i) / 60));
    const curve = trace((index) => data.median[index], head);
    context.strokeStyle = colors;
    context.globalAlpha = 0.22;
    context.lineWidth = Math.max(5, width / 190);
    context.stroke(curve);
    context.globalAlpha = 1;
    context.lineWidth = Math.max(1.4, width / 900);
    context.stroke(curve);
    if (head < to) {
      context.fillStyle = "rgba(228, 237, 241, .5)";
      context.fillRect(x(head), text, 1.5, floor - text);
    }
    marks.forEach((index, order) => {
      const shown = ease(part(time, 2.4 + order * 0.14, 2.8 + order * 0.14));
      context.globalAlpha = shown;
      label("?", x(data.nm[index]), y(data.median[index]) - text * 0.5 + (1 - shown) * 10, INK, "center", 1.7, 600);
    });
    context.globalAlpha = 1;
  };
};

/** Shots appear; the first five leave; the rest gather into the median; ranges are divided by their sums. */
export const SHOTS_ENDS = [2.6, 4.4, 6.6, 9.4] as const;
export const drawShots = (data: SampleSpectrum): SceneDraw => (context, width, height, time, font) => {
  const { text, floor, top, x, label, trace } = frame(context, data, width, height, font);
  const [appear, clean, gather] = SHOTS_ENDS;
  const shown = part(time, 0, appear - 0.2) * data.shots.length;
  const leave = ease(part(time, appear + 0.4, clean - 0.2));
  const together = ease(part(time, clean, gather - 0.3));
  const divide = ease(part(time, gather + 0.9, SHOTS_ENDS[3] - 0.4));
  const crowd = 1 - part(time, gather - 0.7, gather);

  context.lineWidth = Math.max(1, width / 1300);
  data.shots.forEach((values, shot) => {
    const cleaning = shot < CLEANING;
    const alpha = clamp(shown - shot) * (cleaning ? 0.75 * (1 - leave) : 0.2 * crowd);
    if (alpha <= 0) return;
    context.strokeStyle = `rgba(${cleaning ? WARM : ACCENT}, ${alpha})`;
    const rise = cleaning ? leave * 0.25 : 0;
    context.stroke(trace((index) => values[index] + (data.median[index] - values[index]) * (cleaning ? 0 : together) + rise * values[index]));
  });
  if (together > 0) {
    context.strokeStyle = `rgba(${ACCENT}, ${together})`;
    context.lineWidth = Math.max(1.6, width / 800);
    context.stroke(trace((index) => data.median[index] + (data.model[index] - data.median[index]) * divide));
  }
  const ranges = part(time, gather, gather + 0.8);
  if (ranges) data.ranges.forEach(([from, to], index) => {
    context.globalAlpha = ranges;
    context.fillStyle = `rgba(${ACCENT}, .07)`;
    context.fillRect(x(Math.max(from, data.nm[0])), top, x(to) - x(Math.max(from, data.nm[0])), floor - top);
    label(index === 1 ? "÷ сумма" : "÷ сумма диапазона", (x(Math.max(from, data.nm[0])) + x(to)) / 2, top + text * 1.5, INK, "center", 1, 600);
    context.globalAlpha = 1;
  });

  const head = text * 1.4;
  if (together < 0.5) {
    const count = Math.min(data.shots.length, Math.ceil(shown));
    label(leave < 0.5 ? `Выстрел ${decimal.format(count)} из ${data.shots.length}` : `Осталось ${data.shots.length - CLEANING} выстрелов`, width - 8, head, INK, "right", 1.15, 600);
    context.globalAlpha = part(time, 0.2, 0.6) * (1 - leave);
    label("Первые пять чистят поверхность", 8, head, `rgb(${WARM})`, "left", 1.15);
    context.globalAlpha = 1;
  } else {
    context.globalAlpha = part(together, 0.5, 1);
    label(divide < 0.5 ? `Медиана ${data.shots.length - CLEANING} выстрелов` : "Так спектр получает PLS", width - 8, head, INK, "right", 1.15, 600);
    context.globalAlpha = 1;
  }
};
