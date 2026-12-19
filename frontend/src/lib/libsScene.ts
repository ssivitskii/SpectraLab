import { elementColor } from "../components/peakExamples";
import { wavelengthToCss } from "./spectralColor";
import { heroLines } from "./spectralHero";

/**
 * Teaching scene of a LIBS measurement. Every frame depends only on the time, so a step can be
 * replayed, stopped or shown finished. Line positions come from the teaching reference; sizes,
 * plasma colours and durations are schematic.
 */
export const STAGE_ENDS = [1.8, 4.4, 7, 9.8] as const;

const MIN_NM = 385;
const MAX_NM = 690;
const INK = "#e4edf1";
const MUTED = "#a7b8c2";
const ACCENT = "#67d5db";

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const part = (time: number, from: number, to: number) => clamp((time - from) / (to - from));
const easeOut = (value: number) => 1 - (1 - value) ** 3;
/** Stable pseudo-random value, so the plume looks the same in every replay. */
const noise = (index: number, salt: number) => {
  const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

const sparks = Array.from({ length: 90 }, (_, i) => {
  const angle = -Math.PI / 2 + (noise(i, 1) - 0.5) * 2.5;
  return {
    dx: Math.cos(angle),
    dy: Math.sin(angle),
    reach: 0.35 + 1.25 * noise(i, 2),
    delay: 0.5 * noise(i, 3),
    size: 0.7 + 1.5 * noise(i, 4),
    color: wavelengthToCss(heroLines[Math.floor(noise(i, 5) * heroLines.length)].nm),
  };
});

const labelled = (["Fe", "H", "Na"] as const).map(
  (element) => heroLines.filter((line) => line.element === element).sort((a, b) => b.height - a.height)[0],
);

function layout(width: number, height: number) {
  const wide = width >= 640;
  const size = Math.min(width * (wide ? 0.105 : 0.16), height * 0.25);
  return wide
    ? { wide, size, sample: { x: width * 0.17, y: height * 0.72 }, laser: height * 0.07, grating: { x: width * 0.42, y: height * 0.27 }, from: width * 0.5, to: width * 0.965, floor: height * 0.82, plot: height * 0.5 }
    : { wide, size, sample: { x: width * 0.25, y: height * 0.4 }, laser: height * 0.04, grating: { x: width * 0.76, y: height * 0.2 }, from: width * 0.05, to: width * 0.95, floor: height * 0.89, plot: height * 0.33 };
}

export function drawLibsScene(context: CanvasRenderingContext2D, width: number, height: number, time: number, font: string) {
  const { wide, size, sample, laser, grating, from, to, floor, plot } = layout(width, height);
  const text = Math.min(20, Math.max(11, width / 78));
  const x = (nm: number) => from + ((nm - MIN_NM) / (MAX_NM - MIN_NM)) * (to - from);
  const visible = (alpha: number) => {
    const gradient = context.createLinearGradient(from, 0, to, 0);
    for (let i = 0; i <= 30; i++) gradient.addColorStop(i / 30, wavelengthToCss(MIN_NM + ((MAX_NM - MIN_NM) * i) / 30, alpha));
    return gradient;
  };
  const polygon = (...points: [number, number][]) => {
    context.beginPath();
    points.forEach(([px, py], i) => (i ? context.lineTo(px, py) : context.moveTo(px, py)));
    context.closePath();
  };
  const glow = (cx: number, cy: number, radius: number, stops: [number, string][]) => {
    const gradient = context.createRadialGradient(cx, cy, 0, cx, cy, radius);
    stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
    context.fillStyle = gradient;
    context.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  };
  const label = (value: string, px: number, py: number, color = MUTED, align: CanvasTextAlign = "center", weight = 400, scale = 1) => {
    context.font = `${weight} ${text * scale}px ${font}`;
    context.textAlign = align;
    context.fillStyle = color;
    context.fillText(value, px, py);
  };

  context.clearRect(0, 0, width, height);
  context.lineCap = "round";
  context.lineJoin = "round";

  // Sample: a block in oblique view.
  const { x: sx, y: sy } = sample;
  const half = size * 1.05;
  const tilt = size * 0.42;
  const thick = size * 0.5;
  polygon([sx - half, sy], [sx, sy + tilt], [sx, sy + tilt + thick], [sx - half, sy + thick]);
  context.fillStyle = "#2a3942";
  context.fill();
  polygon([sx + half, sy], [sx, sy + tilt], [sx, sy + tilt + thick], [sx + half, sy + thick]);
  context.fillStyle = "#1d2a32";
  context.fill();
  polygon([sx - half, sy], [sx, sy - tilt], [sx + half, sy], [sx, sy + tilt]);
  context.fillStyle = "#3d505b";
  context.fill();
  for (let i = 0; i < 46; i++) {
    const u = noise(i, 7) - 0.5;
    const v = noise(i, 8) - 0.5;
    context.fillStyle = i % 3 ? "rgba(20, 32, 41, .5)" : "rgba(167, 184, 194, .35)";
    context.beginPath();
    context.ellipse(sx + (u - v) * half * 0.94, sy + (u + v) * tilt * 0.94, size * 0.022, size * 0.011, 0, 0, 7);
    context.fill();
  }
  const struck = part(time, 0.75, 1.2);
  if (struck) {
    context.fillStyle = `rgba(12, 18, 23, ${0.85 * struck})`;
    context.beginPath();
    context.ellipse(sx, sy, size * 0.13, size * 0.055, 0, 0, 7);
    context.fill();
  }

  // Laser head and its focused beam.
  const head = size * 0.3;
  context.fillStyle = "#506976";
  context.fillRect(sx - head / 2, laser, head, head * 1.1);
  context.fillStyle = "#30434e";
  polygon([sx - head / 2, laser + head * 1.1], [sx + head / 2, laser + head * 1.1], [sx + head * 0.26, laser + head * 1.5], [sx - head * 0.26, laser + head * 1.5]);
  context.fill();
  const muzzle = laser + head * 1.5;

  context.globalCompositeOperation = "lighter";
  const charge = part(time, 0, 0.5) * (1 - part(time, 1.9, 2.3));
  if (charge) glow(sx, muzzle, head * 0.9, [[0, `rgba(103, 213, 219, ${0.7 * charge})`], [1, "rgba(103, 213, 219, 0)"]]);
  const reach = easeOut(part(time, 0.5, 0.75));
  const beam = reach * (1 - part(time, 1.9, 2.3));
  if (beam) {
    const tip = muzzle + (sy - muzzle) * reach;
    for (const [spread, alpha] of [[1, 0.16], [0.5, 0.35], [0.18, 0.9]]) {
      context.fillStyle = spread < 0.2 ? `rgba(228, 237, 241, ${alpha * beam})` : `rgba(103, 213, 219, ${alpha * beam})`;
      polygon([sx - head * 0.26 * spread, muzzle], [sx + head * 0.26 * spread, muzzle], [sx + 1.2, tip], [sx - 1.2, tip]);
      context.fill();
    }
    glow(sx, sy, size * 0.5 * struck + 1, [[0, `rgba(255, 255, 255, ${0.95 * beam})`], [0.25, `rgba(146, 229, 233, ${0.6 * beam})`], [1, "rgba(103, 213, 219, 0)"]]);
  }

  // Plasma plume and the atoms that glow in it.
  const growth = easeOut(part(time, 1.8, 3));
  const strength = growth * (1 - 0.35 * part(time, 3, 4.4)) * (1 - 0.45 * part(time, 7, 8.6));
  const plumeY = sy - size * 0.42 * growth;
  if (growth) {
    glow(sx, plumeY, size * 1.75 * growth, [[0, `rgba(120, 130, 255, ${0.42 * strength})`], [0.45, `rgba(150, 90, 230, ${0.2 * strength})`], [1, "rgba(90, 60, 200, 0)"]]);
    glow(sx, plumeY + size * 0.12, size * 0.85 * growth, [[0, `rgba(255, 255, 255, ${strength})`], [0.3, `rgba(205, 225, 255, ${0.75 * strength})`], [1, "rgba(130, 150, 255, 0)"]]);
    for (const spark of sparks) {
      const age = part(time, 1.9 + spark.delay, 3.5 + spark.delay);
      if (!age) continue;
      const distance = size * spark.reach * easeOut(age);
      context.globalAlpha = Math.min(1, age * 6) * (1 - 0.45 * age) * (1 - 0.5 * part(time, 7, 8.6));
      context.fillStyle = spark.color;
      context.beginPath();
      context.arc(sx + spark.dx * distance, sy + spark.dy * distance, spark.size * Math.max(1, size / 75), 0, 7);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  // Collected light reaches the grating, which sends every wavelength its own way.
  const dim = 1 - 0.72 * part(time, 7, 8);
  const collected = easeOut(part(time, 4.4, 5.2));
  if (collected) {
    const gx = sx + (grating.x - sx) * collected;
    const gy = plumeY + (grating.y - plumeY) * collected;
    const length = Math.hypot(grating.x - sx, grating.y - plumeY);
    const nx = -(grating.y - plumeY) / length;
    const ny = (grating.x - sx) / length;
    for (const [spread, alpha] of [[size * 0.11, 0.16], [size * 0.04, 0.5]]) {
      context.fillStyle = `rgba(228, 237, 241, ${alpha * dim})`;
      const end = spread * (0.35 + 0.65 * collected);
      polygon([sx + nx * spread * 0.35, plumeY + ny * spread * 0.35], [gx + nx * end, gy + ny * end], [gx - nx * end, gy - ny * end], [sx - nx * spread * 0.35, plumeY - ny * spread * 0.35]);
      context.fill();
    }
  }
  const fan = easeOut(part(time, 5.1, 6.1));
  if (fan) {
    const at = (px: number): [number, number] => [grating.x + (px - grating.x) * fan, grating.y + (floor - grating.y) * fan];
    context.globalAlpha = dim;
    polygon([grating.x, grating.y], at(from), at(to));
    context.fillStyle = visible(0.11);
    context.fill();
    for (const line of heroLines) {
      const [px, py] = at(x(line.nm));
      context.globalAlpha = dim * (0.3 + 0.7 * line.height);
      context.strokeStyle = wavelengthToCss(line.nm);
      context.lineWidth = Math.max(1, size / 70);
      context.beginPath();
      context.moveTo(grating.x, grating.y);
      context.lineTo(px, py);
      context.stroke();
    }
    context.globalAlpha = 1;
  }
  context.globalCompositeOperation = "source-over";

  // Grating: a tilted ruled plate.
  context.save();
  context.translate(grating.x, grating.y);
  // Tilted so that the beam really would reflect towards the detector.
  context.rotate(wide ? 0.06 : 0.75);
  const plate = size * 0.62;
  context.fillStyle = "#30434e";
  context.fillRect(-plate / 2, -size * 0.12, plate, size * 0.12);
  context.strokeStyle = "rgba(167, 184, 194, .7)";
  context.lineWidth = 1;
  context.beginPath();
  for (let i = 1; i < 14; i++) {
    const px = -plate / 2 + (plate * i) / 14;
    context.moveTo(px, -size * 0.12);
    context.lineTo(px, 0);
  }
  context.stroke();
  context.restore();

  // Detector strip, then the recorded curve above it.
  const strip = Math.max(8, size * 0.13);
  context.fillStyle = "#1c2c35";
  context.fillRect(from, floor, to - from, strip);
  const lit = part(time, 6, 6.7);
  if (lit) {
    context.globalAlpha = 0.2 * lit;
    context.fillStyle = visible(1);
    context.fillRect(from, floor, to - from, strip);
    for (const line of heroLines) {
      context.globalAlpha = lit * (0.45 + 0.55 * line.height);
      context.fillStyle = wavelengthToCss(line.nm);
      context.fillRect(x(line.nm) - 1.3, floor - 2, 2.6, strip + 4);
    }
    context.globalAlpha = 1;
  }
  label("Детектор", to, floor + strip + text * 1.35, MUTED, "right");
  for (const nm of [400, 500, 600]) label(nm === 600 ? "600 нм" : String(nm), x(nm), floor + strip + text * 1.35);

  const rise = easeOut(part(time, 7, 8.6));
  if (rise) {
    const trace = (first: number, end: number) => {
      const path = new Path2D();
      for (let i = Math.round(first * 4); i <= end * 4; i++) {
        const nm = i / 4;
        let signal = 0.012 + 0.014 * noise(i, 9);
        for (const line of heroLines) signal = Math.max(signal, line.height * Math.exp(-(((nm - line.nm) / 0.9) ** 2)));
        path.lineTo(x(nm), floor - 4 - signal * plot * rise);
      }
      return path;
    };
    const curve = trace(MIN_NM, MAX_NM);
    const area = new Path2D(curve);
    area.lineTo(to, floor - 4);
    area.lineTo(from, floor - 4);
    context.globalAlpha = 0.3 * rise;
    context.fillStyle = visible(1);
    context.fill(area);
    context.globalAlpha = rise;
    context.strokeStyle = ACCENT;
    context.lineWidth = Math.max(1.6, width / 700);
    context.stroke(curve);
    // Each element's whole set of lines takes its colour, not only the labelled one.
    context.lineWidth *= 1.4;
    for (const line of heroLines) {
      context.globalAlpha = easeOut(part(time, 8.4, 9));
      context.strokeStyle = elementColor(line.element);
      context.stroke(trace(line.nm - 2, line.nm + 2));
    }
    labelled.forEach((line, i) => {
      const shown = easeOut(part(time, 8.5 + i * 0.3, 8.9 + i * 0.3));
      context.globalAlpha = shown;
      label(line.element, x(line.nm), floor - 4 - line.height * plot - text * 0.7 + (1 - shown) * 8, elementColor(line.element), "center", 600, 1.6);
    });
    context.globalAlpha = 1;
  }

  label("Лазер", sx + head * 0.8, laser + head * 0.75, MUTED, "left");
  label("Образец", sx, Math.min(sy + tilt + thick + text * 1.5, height - text * 0.4));
  label(wide ? "Дифракционная решётка" : "Решётка", grating.x, grating.y - size * (wide ? 0.28 : 0.42), MUTED);
  if (growth > 0.5 && time < 7) {
    context.globalAlpha = part(time, 2.6, 3.1) * (1 - part(time, 6.6, 7));
    label("Плазма", sx - size * 0.95, plumeY - size * 0.25, INK, "right");
    context.globalAlpha = 1;
  }
}
