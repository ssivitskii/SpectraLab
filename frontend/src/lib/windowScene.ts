import type { SceneDraw } from "../components/sceneClock";

/**
 * Why a window survives a shifted scale. The peak is a teaching one; both meters are computed the way
 * `line-logistic` measures its windows: the 90th percentile above the median of the side bands.
 */
export const WINDOW_NM = 1.2;
const SIDE = [1.6, 2.5] as const;
const REACH = 2.8;
const SHIFT_NM = 0.8;
const SIGMA_NM = 0.5 / 2.3548;
const FLOOR = 0.1;
const STEP = 0.05;

export const WINDOW_ENDS = [1.2, 4.6] as const;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const part = (time: number, from: number, to: number) => clamp((time - from) / (to - from));
const smooth = (value: number) => value * value * (3 - 2 * value);
const signal = (nm: number, shift: number) => FLOOR + 0.9 * Math.exp(-0.5 * ((nm - shift) / SIGMA_NM) ** 2);
const quantile = (values: number[], share: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  const place = (sorted.length - 1) * share;
  const low = Math.floor(place);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (place - low);
};

/** Signal above the background in the reference point and in the window, as a share of the unshifted one. */
export function measure(shift: number) {
  const offsets = Array.from({ length: Math.round((2 * SIDE[1]) / STEP) + 1 }, (_, i) => -SIDE[1] + i * STEP);
  const values = (at: number, inside: (distance: number) => boolean) => offsets.filter((nm) => inside(Math.abs(nm))).map((nm) => signal(nm, at));
  const above = (at: number) => {
    const background = quantile(values(at, (d) => d >= SIDE[0] - 1e-9), 0.5);
    return { point: signal(0, at) - background, window: quantile(values(at, (d) => d <= WINDOW_NM + 1e-9), 0.9) - background };
  };
  const [now, start] = [above(shift), above(0)];
  return { point: Math.max(0, now.point / start.point), window: now.window / start.window };
}

const INK = "#e4edf1";
const MUTED = "#a7b8c2";
const ACCENT = "#67d5db";
const WARM = "#edc485";
const tenth = (value: number) => value.toLocaleString("ru", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const drawWindow: SceneDraw = (context, width, height, time, font) => {
  const shift = SHIFT_NM * smooth(part(time, WINDOW_ENDS[0], WINDOW_ENDS[1] - 0.6));
  const wide = width > 700;
  const text = Math.min(26, Math.max(12, width / 66));
  const right = wide ? width * 0.66 : width;
  const floor = (wide ? height : height * 0.6) - text * 2;
  const top = text * 2.4;
  const x = (nm: number) => ((nm + REACH) / (2 * REACH)) * right;
  const y = (value: number) => floor - value * (floor - top);
  const label = (value: string, px: number, py: number, color = MUTED, align: CanvasTextAlign = "center", scale = 1, weight = 400) => {
    context.font = `${weight} ${text * scale}px ${font}`;
    context.textAlign = align;
    context.fillStyle = color;
    context.fillText(value, px, py);
  };
  context.clearRect(0, 0, width, height);
  context.lineJoin = "round";

  context.fillStyle = "rgba(228, 237, 241, .06)";
  for (const from of [-SIDE[1], SIDE[0]]) context.fillRect(x(from), top, x(SIDE[1]) - x(SIDE[0]), floor - top);
  context.fillStyle = "rgba(103, 213, 219, .16)";
  context.fillRect(x(-WINDOW_NM), top, x(WINDOW_NM) - x(-WINDOW_NM), floor - top);
  label(`Окно ±${tenth(WINDOW_NM)} нм`, x(0), top - text * 0.6, ACCENT, "center", 1, 600);
  label("Фон", x(-2.05), top - text * 0.6);
  label("Фон", x(2.05), top - text * 0.6);
  label("Место линии по справочнику", x(0), floor + text * 1.5);
  if (shift > 0.02) label(`Сдвиг ${tenth(shift)} нм`, x(shift) + text, y(1) + text, INK, "left", 1, 600);

  context.setLineDash([6, 6]);
  context.strokeStyle = WARM;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(x(0), top);
  context.lineTo(x(0), floor);
  context.stroke();
  context.setLineDash([]);

  context.beginPath();
  for (let nm = -REACH; nm <= REACH; nm += 0.02) context.lineTo(x(nm), y(signal(nm, shift)));
  context.strokeStyle = INK;
  context.lineWidth = Math.max(2, width / 480);
  context.stroke();
  context.beginPath();
  context.arc(x(0), y(signal(0, shift)), Math.max(5, width / 180), 0, 7);
  context.fillStyle = WARM;
  context.fill();

  // What each way of looking still sees.
  const seen = measure(shift);
  const meters: [string, number, string][] = [["Сигнал в точке", seen.point, WARM], ["Сигнал в окне", seen.window, ACCENT]];
  const left = wide ? right + text * 2.4 : 0;
  const size = width - left;
  meters.forEach(([name, value, color], index) => {
    const line = wide ? height * (0.3 + index * 0.34) : height * 0.72 + index * text * 4;
    label(name, left, line, MUTED, "left");
    label(`${Math.round(value * 100)}%`, width, line, color, "right", wide ? 1.9 : 1.3, 600);
    context.fillStyle = "rgba(228, 237, 241, .1)";
    context.fillRect(left, line + text * 0.7, size, text * 0.8);
    context.fillStyle = color;
    context.fillRect(left, line + text * 0.7, size * Math.min(1, value), text * 0.8);
  });
};
