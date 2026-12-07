import { useId, useMemo, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { wavelengthToCss } from "../lib/spectralColor";
import { spikeCeiling } from "./plotData";
import "./SpectrumNavigator.css";

type Range = [number, number];
type Drag = { mode: "pan" | "start" | "end" | "new"; anchor: number; origin: Range };

const WIDTH = 1000;
const HEIGHT = 56;
const BUCKETS = 500;
const HANDLE_PX = 10;
const format = new Intl.NumberFormat("ru", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const precise = new Intl.NumberFormat("ru", { minimumFractionDigits: 2, maximumFractionDigits: 3 });

/**
 * Overview of the whole spectrum with the visible window as a draggable frame.
 * Drag the frame to pan, its edges to resize, empty space to draw a new window;
 * double-click or Home resets. Arrow keys pan, + and − zoom.
 */
export function SpectrumNavigator({ wavelength, intensity, view, unitsLabel, onChange, hoverNm, nearest }: {
  wavelength: number[];
  intensity: number[];
  view?: Range;
  unitsLabel: string;
  onChange: (range: Range | null) => void;
  hoverNm?: number | null;
  nearest?: { element: string; nm: number } | null;
}) {
  const id = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const frame = useRef<number | undefined>(undefined);
  const start = wavelength[0];
  const end = wavelength[wavelength.length - 1];
  const span = end - start;
  const minSpan = Math.max(span * 0.002, 0.05);
  const [from, to] = view ?? [start, end];
  const x = (nm: number) => (span > 0 ? ((nm - start) / span) * WIDTH : 0);

  const envelope = useMemo(() => {
    if (!wavelength.length || span <= 0) return "";
    const top = new Array<number>(BUCKETS).fill(0);
    let max = 0;
    for (let i = 0; i < wavelength.length; i++) {
      const bucket = Math.min(BUCKETS - 1, Math.floor(((wavelength[i] - start) / span) * BUCKETS));
      const value = Math.max(0, intensity[i]);
      if (value > top[bucket]) top[bucket] = value;
      if (value > max) max = value;
    }
    max = spikeCeiling(top) ?? max;
    const scale = max > 0 ? (HEIGHT - 14) / Math.sqrt(max) : 0;
    const base = HEIGHT - 8;
    const points = top.map((value, i) => `${((i + 0.5) * WIDTH / BUCKETS).toFixed(1)},${(base - Math.sqrt(Math.min(value, max)) * scale).toFixed(1)}`);
    return `M0,${base}L${points.join("L")}L${WIDTH},${base}Z`;
  }, [wavelength, intensity, start, span]);

  const band = useMemo(() => {
    const low = Math.max(380, start);
    const high = Math.min(750, end);
    if (high <= low) return [];
    return Array.from({ length: 30 }, (_, i) => {
      const nm = low + ((high - low) * (i + 0.5)) / 30;
      return { offset: i / 29, color: wavelengthToCss(nm) };
    });
  }, [start, end]);

  const clamp = (range: Range): Range => {
    let [a, b] = range[0] <= range[1] ? range : [range[1], range[0]];
    if (b - a < minSpan) {
      const middle = (a + b) / 2;
      a = middle - minSpan / 2;
      b = middle + minSpan / 2;
    }
    if (a < start) { b += start - a; a = start; }
    if (b > end) { a -= b - end; b = end; }
    return [Math.max(start, a), Math.min(end, b)];
  };

  const emit = (range: Range) => {
    window.cancelAnimationFrame(frame.current ?? 0);
    frame.current = window.requestAnimationFrame(() => onChange(clamp(range)));
  };

  const nmAt = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return start;
    return start + Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * span;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || span <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const left = ((from - start) / span) * rect.width;
    const right = ((to - start) / span) * rect.width;
    const nm = nmAt(event.clientX);
    const mode: Drag["mode"] = Math.abs(px - left) <= HANDLE_PX ? "start"
      : Math.abs(px - right) <= HANDLE_PX ? "end"
      : px > left && px < right && to - from < span * 0.999 ? "pan" : "new";
    drag.current = { mode, anchor: nm, origin: [from, to] };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    const nm = nmAt(event.clientX);
    const [a, b] = state.origin;
    if (state.mode === "pan") {
      const shift = nm - state.anchor;
      emit([a + shift, b + shift]);
    } else if (state.mode === "start") emit([Math.min(nm, b - minSpan), b]);
    else if (state.mode === "end") emit([a, Math.max(nm, a + minSpan)]);
    else if (Math.abs(nm - state.anchor) > minSpan) emit([state.anchor, nm]);
  };

  const onPointerUp = () => { drag.current = null; };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const width = to - from;
    const step = event.shiftKey ? width * 0.5 : width * 0.1;
    const middle = (from + to) / 2;
    const zoom = (factor: number) => emit([middle - (width * factor) / 2, middle + (width * factor) / 2]);
    const actions: Record<string, () => void> = {
      ArrowLeft: () => emit([from - step, to - step]),
      ArrowRight: () => emit([from + step, to + step]),
      "+": () => zoom(0.7),
      "=": () => zoom(0.7),
      "-": () => zoom(1 / 0.7),
      Home: () => onChange(null),
    };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  };

  const zoomed = to - from < span * 0.999;
  return (
    <div className="spectrum-navigator">
      <div className="spectrum-navigator-readout">
        <span>
          Видимая область <b>{format.format(from)}–{format.format(to)}</b> {unitsLabel}
          {zoomed && <button type="button" className="spectrum-navigator-reset" onClick={() => onChange(null)}>Полный диапазон</button>}
        </span>
        <span className="spectrum-navigator-hover" aria-live="off">
          {hoverNm != null && Number.isFinite(hoverNm) && <>
            <i style={{ background: wavelengthToCss(hoverNm) }} aria-hidden="true" />
            λ <b>{precise.format(hoverNm)}</b> {unitsLabel}
            {nearest && <> · ближайшая линия <b>{nearest.element} {precise.format(nearest.nm)}</b></>}
          </>}
        </span>
      </div>
      <div ref={box} className="spectrum-navigator-track" tabIndex={0} role="group"
        aria-label={`Обзор спектра, видимая область ${format.format(from)}–${format.format(to)} ${unitsLabel}. Стрелки сдвигают область, плюс и минус меняют масштаб, Home показывает весь спектр.`}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onDoubleClick={() => onChange(null)} onKeyDown={onKeyDown}>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#67d5db" stopOpacity=".5" />
              <stop offset="1" stopColor="#67d5db" stopOpacity=".05" />
            </linearGradient>
            {band.length > 0 && <linearGradient id={`${id}-band`} x1="0" x2="1" y1="0" y2="0">
              {band.map((stop) => <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />)}
            </linearGradient>}
          </defs>
          {band.length > 0 && <rect x={x(Math.max(380, start))} y={HEIGHT - 6} width={x(Math.min(750, end)) - x(Math.max(380, start))} height="6" fill={`url(#${id}-band)`} opacity=".75" />}
          <path d={envelope} fill={`url(#${id}-fill)`} stroke="#67d5db" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <rect className="spectrum-navigator-shade" x="0" y="0" width={x(from)} height={HEIGHT} />
          <rect className="spectrum-navigator-shade" x={x(to)} y="0" width={Math.max(0, WIDTH - x(to))} height={HEIGHT} />
          <rect className="spectrum-navigator-window" x={x(from)} y="0.5" width={Math.max(1, x(to) - x(from))} height={HEIGHT - 1} vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="spectrum-navigator-handle" style={{ left: `${(x(from) / WIDTH) * 100}%` }} aria-hidden="true" />
        <span className="spectrum-navigator-handle" style={{ left: `${(x(to) / WIDTH) * 100}%` }} aria-hidden="true" />
      </div>
    </div>
  );
}
