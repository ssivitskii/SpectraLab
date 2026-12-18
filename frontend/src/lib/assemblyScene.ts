import type { PredictionAssembly } from "../api/client";
import { elementColor } from "../components/peakExamples";
import { spectralStops } from "./spectralColor";

const INK = "#e4edf1";
const MUTED = "#a7b8c2";
const GRID = "#2b3e49";
const INTRO = 1.6;
const STEP = 2.4;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const easeOut = (value: number) => 1 - (1 - value) ** 3;

/** Weight of a template while it is being tried: too low, too high, then the fitted value. */
const settle = (progress: number) => (progress >= 1 ? 1 : 1 - Math.exp(-4 * progress) * Math.cos(3 * Math.PI * progress));

/** Steps: the measured spectrum, each detected element, then everything the sum did not need. */
export function assemblyEnds(detected: number): number[] {
  return Array.from({ length: detected + 2 }, (_, i) => INTRO + i * STEP);
}

/**
 * Draws the fit of the saved result as a mirror: the analysed spectrum above the axis, the sum of the
 * templates below it, so a peak without a partner is still unexplained. Curves and weights come
 * from the model; only the order and pace are staged.
 */
export function drawAssembly(
  assembly: PredictionAssembly, context: CanvasRenderingContext2D, width: number, height: number, time: number, font: string,
) {
  const { wavelength_nm: nm, signal, components } = assembly;
  const detected = components.filter((component) => component.detected);
  const text = Math.min(20, Math.max(11, width / 80));
  const left = 14;
  const right = width - 14;
  const top = text * 2.6;
  const bottom = height - text * 2.2;
  const axis = (top + bottom) / 2;
  const half = (bottom - top) / 2 - text * 1.9;
  const first = nm[0];
  const last = nm[nm.length - 1];
  const total = signal.map((_, i) => components.reduce((sum, component) => sum + component.contribution[i], 0));
  const ceiling = Math.max(...signal.map(Math.abs), ...total);
  const x = (value: number) => left + ((value - first) / (last - first)) * (right - left);
  const size = (value: number) => (value / ceiling) * half;
  const stroke = Math.max(1.6, width / 620);

  context.clearRect(0, 0, width, height);
  context.lineJoin = "round";
  const finale = INTRO + detected.length * STEP;
  const leftover = easeOut(clamp((time - finale) / 0.9));
  const dim = 1 - 0.72 * leftover;

  // The visible spectrum is the mirror axis.
  const ribbon = context.createLinearGradient(left, 0, right, 0);
  for (const stop of spectralStops(first, last, 40)) ribbon.addColorStop(stop.offset, stop.color);
  context.fillStyle = ribbon;
  context.globalAlpha = 0.75 * dim;
  context.fillRect(left, axis - 1, right - left, 2);
  context.globalAlpha = 1;

  context.font = `${text}px ${font}`;
  context.lineWidth = 1;
  context.strokeStyle = GRID;
  for (let tick = Math.ceil(first / 100) * 100; tick < last; tick += 100) {
    context.beginPath();
    context.moveTo(x(tick), top);
    context.lineTo(x(tick), bottom);
    context.stroke();
    context.fillStyle = MUTED;
    context.textAlign = "center";
    context.fillText(tick + 100 < last ? String(tick) : `${tick} нм`, x(tick), bottom + text * 1.5);
  }

  // Measured signal, drawn from left to right in the first step.
  const curve = new Path2D();
  signal.forEach((value, i) => curve.lineTo(x(nm[i]), axis - 3 - size(value)));
  context.save();
  context.beginPath();
  context.rect(0, 0, left + (right - left) * easeOut(clamp(time / 1.4)), height);
  context.clip();
  context.globalAlpha = dim;
  context.strokeStyle = INK;
  context.lineWidth = stroke * 0.85;
  context.stroke(curve);
  context.restore();

  // Each template hangs below the axis under the ones already added.
  const base = new Float64Array(nm.length);
  let quality = 0;
  detected.forEach((component, index) => {
    const start = INTRO + index * STEP;
    const progress = clamp((time - start) / 1.7);
    if (!progress) return;
    const weight = settle(progress);
    const color = elementColor(component.element);
    const faint = 0.004 * Math.max(...component.contribution);
    context.fillStyle = color;
    context.strokeStyle = color;
    context.lineWidth = stroke;
    context.globalAlpha = dim;
    // Only where this template has a line; otherwise its outline would repaint its neighbours.
    for (let from = 0; from < nm.length; from++) {
      if (component.contribution[from] <= faint) continue;
      let to = from;
      while (to + 1 < nm.length && component.contribution[to + 1] > faint) to++;
      const peak = new Path2D();
      const begin = Math.max(0, from - 1);
      const end = Math.min(nm.length - 1, to + 1);
      for (let i = begin; i <= end; i++) peak.lineTo(x(nm[i]), axis + 3 + size(base[i] + component.contribution[i] * weight));
      for (let i = end; i >= begin; i--) peak.lineTo(x(nm[i]), axis + 3 + size(base[i]));
      peak.closePath();
      context.fill(peak);
      context.stroke(peak);
      from = to;
    }
    for (let i = 0; i < base.length; i++) base[i] += component.contribution[i] * weight;
    quality += (component.fit_quality - quality) * easeOut(clamp((time - start - 0.5) / 1.2));

    const shown = easeOut(clamp((time - start - 1.1) / 0.5));
    const highest = component.contribution.indexOf(Math.max(...component.contribution));
    context.globalAlpha = shown;
    context.font = `600 ${text * 1.6}px ${font}`;
    context.textAlign = "center";
    context.fillText(component.element, x(nm[highest]), axis + 3 + size(total[highest]) + text * 1.75 - (1 - shown) * 8);
  });
  // The weak components belong to the fit as well; only their size keeps them out of the answer.
  if (detected.length < components.length) quality += (assembly.fit_quality - quality) * leftover;

  if (leftover) {
    const residual = new Path2D();
    signal.forEach((value, i) => residual.lineTo(x(nm[i]), axis - size(value - total[i])));
    context.globalAlpha = leftover;
    context.strokeStyle = INK;
    context.lineWidth = stroke;
    context.stroke(residual);
  }
  context.globalAlpha = 1;

  context.font = `${text}px ${font}`;
  context.fillStyle = MUTED;
  context.textAlign = "right";
  context.fillText("Спектр", right, top + text * 0.9);
  context.fillText("Сумма шаблонов", right, bottom - text * 0.3);
  context.textAlign = "left";
  const caption = "Совпадение ";
  context.fillText(caption, left, text * 1.5);
  const offset = context.measureText(caption).width;
  context.font = `600 ${text * 1.25}px ${font}`;
  context.fillStyle = INK;
  context.fillText(`${Math.round(quality * 100)}%`, left + offset + 2, text * 1.55);
}
