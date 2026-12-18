import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { SeriesShotDiagnostic } from "../api/client";
import { AZIMUTH_LIMIT, ELEVATION_LIMITS, buildRelief, pickRelief, reliefHeight, reliefProjection, type ReliefShot, type ReliefView } from "../lib/shotRelief";
import { spectralStops } from "../lib/spectralColor";
import { chartColors } from "./chartTheme";
import { Icon } from "./Icon";
import "./ShotRelief.css";

const HOME = { azimuth: 24, elevation: 34 };
const FLOOR = "#111e26"; // --input
const RISE_MS = 420;
const STAGGER_MS = 34;

type Status = "accepted" | "rejected" | "skipped";
const STATUS_LABELS: Record<Status, string> = { accepted: "принят", rejected: "отклонён", skipped: "пропущен" };
const STATUS_COLORS = { rejected: chartColors.active, skipped: chartColors.reference };

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

export function ShotRelief({ wavelengths, shots, diagnostics, activeShotNumber }: {
  wavelengths: number[];
  shots: ReliefShot[];
  diagnostics?: SeriesShotDiagnostic[];
  activeShotNumber?: number | null;
}) {
  const relief = useMemo(() => buildRelief(wavelengths, shots), [wavelengths, shots]);
  const status = useMemo(() => {
    const known = new Map(diagnostics?.map((shot) => [shot.shot_number, shot.status]));
    return (shotNumber: number): Status =>
      !known.has(shotNumber) ? "skipped" : known.get(shotNumber) === "rejected_quality" ? "rejected" : "accepted";
  }, [diagnostics]);
  const statuses = new Set(shots.map((shot) => status(shot.shotNumber)));

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const angles = useRef({ ...HOME });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const startedAt = useRef<number | null>(null);
  const frame = useRef(0);
  const [root, setRoot] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState<{ row: number; vertex: number; x: number; y: number } | null>(null);

  const view = useCallback((): ReliefView => {
    const canvas = canvasRef.current;
    return { ...angles.current, width: canvas?.clientWidth ?? 0, height: canvas?.clientHeight ?? 0, root };
  }, [root]);

  const draw = useCallback((now: number): boolean => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !relief) return false;
    const current = view();
    if (current.width < 120) return false;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth = Math.round(current.width * ratio);
    const pixelHeight = Math.round(current.height * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, current.width, current.height);

    const p = reliefProjection(relief, current);
    const { rows, minNm, maxNm, ceiling } = relief;
    const last = rows.length - 1;
    const elapsed = startedAt.current === null ? Infinity : now - startedAt.current;
    const stops = spectralStops(minNm, maxNm, 64);
    const font = getComputedStyle(canvas).fontFamily;

    // Floor: wavelength guides along the depth, labelled at the front edge.
    // Full screen is meant for a projector, so its labels are larger.
    const size = current.width > 1000 ? 20 : 12;
    context.font = `${size}px ${font}`;
    context.textAlign = "center";
    context.lineWidth = 1;
    const tick = maxNm - minNm > 300 ? 100 : maxNm - minNm > 60 ? 20 : maxNm - minNm > 6 ? 2 : 0.2;
    for (let index = Math.ceil(minNm / tick); index * tick <= maxNm; index++) {
      const nm = index * tick;
      context.strokeStyle = chartColors.grid;
      context.beginPath();
      context.moveTo(p.x(nm, 0), p.floor(nm, 0) + 5);
      context.lineTo(p.x(nm, last), p.floor(nm, last));
      context.stroke();
      context.fillStyle = chartColors.muted;
      const unit = (index + 1) * tick > maxNm ? " нм" : "";
      context.fillText(`${Number(nm.toFixed(1))}${unit}`, p.x(nm, 0), p.floor(nm, 0) + 7 + size);
    }

    for (let r = last; r >= 0; r--) {
      const row = rows[r];
      const t = clamp((elapsed - r * STAGGER_MS) / RISE_MS, 0, 1);
      if (t === 0) continue;
      const rise = 1 - (1 - t) ** 3;
      const rowStatus = status(row.shotNumber);
      const active = hover?.row === r || activeShotNumber === row.shotNumber;

      // Height does not move a point sideways in this projection, so one gradient colours the whole row by wavelength.
      const gradient = context.createLinearGradient(p.x(minNm, r), 0, p.x(maxNm, r), 0);
      for (const stop of stops) gradient.addColorStop(stop.offset, stop.color);
      const ink = rowStatus === "accepted" ? gradient : STATUS_COLORS[rowStatus];

      for (let from = 0; from < row.nm.length;) {
        let to = from + 1;
        while (to < row.nm.length && !row.gap[to]) to++;
        const ridge = new Path2D();
        for (let i = from; i < to; i++) {
          const y = p.floor(row.nm[i], r) - p.lift * rise * reliefHeight(row.value[i], ceiling, current.root);
          if (i === from) ridge.moveTo(p.x(row.nm[i], r), y);
          else ridge.lineTo(p.x(row.nm[i], r), y);
        }
        const curtain = new Path2D(ridge);
        curtain.lineTo(p.x(row.nm[to - 1], r), p.floor(row.nm[to - 1], r));
        curtain.lineTo(p.x(row.nm[from], r), p.floor(row.nm[from], r));
        curtain.closePath();
        context.globalAlpha = 1;
        context.fillStyle = FLOOR;
        context.fill(curtain);
        context.globalAlpha = active ? 0.45 : 0.16;
        context.fillStyle = ink;
        context.fill(curtain);
        context.strokeStyle = active ? chartColors.ink : ink;
        context.lineJoin = "round";
        // Farther rows are dimmer, which reads as depth.
        context.globalAlpha = active ? 1 : 0.95 - (0.5 * r) / Math.max(1, last);
        context.lineWidth = active ? 1.8 : 1.1;
        context.stroke(ridge);
        from = to;
      }
      context.globalAlpha = 1;
    }

    // Shot numbers along the right edge.
    context.textAlign = "left";
    const every = rows.length > 30 ? 10 : rows.length > 12 ? 5 : 1;
    rows.forEach((row, r) => {
      if (r !== 0 && row.shotNumber % every) return;
      const rowStatus = status(row.shotNumber);
      context.fillStyle = rowStatus === "accepted" ? chartColors.muted : STATUS_COLORS[rowStatus];
      context.fillText(`№${row.shotNumber}`, p.x(maxNm, r) + 11, p.floor(maxNm, r) + 4);
    });

    if (hover) {
      const row = rows[hover.row];
      const nm = row.nm[hover.vertex];
      context.fillStyle = chartColors.ink;
      context.beginPath();
      context.arc(p.x(nm, hover.row), p.floor(nm, hover.row) - p.lift * reliefHeight(row.value[hover.vertex], ceiling, current.root), 4, 0, 7);
      context.fill();
    }
    return elapsed < last * STAGGER_MS + RISE_MS;
  }, [activeShotNumber, hover, relief, status, view]);

  const request = useCallback(() => {
    cancelAnimationFrame(frame.current);
    const step = (now: number) => {
      if (draw(now)) frame.current = requestAnimationFrame(step);
      else startedAt.current = null;
    };
    frame.current = requestAnimationFrame(step);
  }, [draw]);

  const play = () => {
    if (!reducedMotion()) startedAt.current = performance.now();
    setHover(null);
    request();
  };

  // Shots land one after another when the relief opens.
  useEffect(() => {
    startedAt.current = reducedMotion() ? null : performance.now();
  }, [relief]);

  useEffect(() => {
    request();
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return () => cancelAnimationFrame(frame.current);
    const observer = new ResizeObserver(request);
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
    };
  }, [request]);

  if (!relief) return <p className="muted">Для рельефа нужны отдельные выстрелы с двумя и более длинами волн.</p>;

  const rotate = (azimuth: number, elevation: number) => {
    angles.current = {
      azimuth: clamp(angles.current.azimuth + azimuth, -AZIMUTH_LIMIT, AZIMUTH_LIMIT),
      elevation: clamp(angles.current.elevation + elevation, ...ELEVATION_LIMITS),
    };
    setHover(null);
    request();
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (drag.current) {
      rotate((event.clientX - drag.current.x) * 0.3, (event.clientY - drag.current.y) * 0.25);
      drag.current = { x: event.clientX, y: event.clientY };
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const hit = startedAt.current === null ? pickRelief(relief, view(), x, y) : null;
    setHover(hit && { ...hit, x, y });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const steps: Record<string, [number, number]> = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] };
    const step = steps[event.key];
    if (!step) return;
    event.preventDefault();
    rotate(...step);
  };

  const stop = () => {
    drag.current = null;
    setDragging(false);
  };
  const hovered = hover && relief.rows[hover.row];

  return (
    <div>
      <div className="chart-toolbar shot-relief-toolbar">
        <button type="button" className={`pill ${root ? "pill-active" : ""}`} aria-pressed={root} onClick={() => { setHover(null); setRoot(!root); }}>
          Усилить слабые линии
        </button>
        <button type="button" className="pill" onClick={play}>Повторить выстрелы</button>
        <button type="button" className="pill" onClick={() => rotate(HOME.azimuth - angles.current.azimuth, HOME.elevation - angles.current.elevation)}>
          <Icon name="refresh" size={14} />
          Исходный ракурс
        </button>
        {document.fullscreenEnabled && (
          <button type="button" className="pill" onClick={() => void frameRef.current?.requestFullscreen()}>На весь экран</button>
        )}
        <div className="cluster text-small text-muted series-legend">
          {(["skipped", "rejected"] as const).filter((key) => statuses.has(key)).map((key) => (
            <span key={key} className="series-legend-item">
              <span className="legend-sample" style={{ color: STATUS_COLORS[key] }} />
              {key === "skipped" ? "Пропущены в начале серии" : "Отклонённые"}
            </span>
          ))}
        </div>
      </div>
      <div className="shot-relief" ref={frameRef}>
        <canvas
          ref={canvasRef}
          className={dragging ? "is-dragging" : undefined}
          role="img"
          tabIndex={0}
          aria-label={`Трёхмерный рельеф серии: выстрелов ${shots.length}, ${relief.minNm.toFixed(0)}–${relief.maxNm.toFixed(0)} нм. Поворот стрелками.`}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture?.(event.pointerId);
            drag.current = { x: event.clientX, y: event.clientY };
            setDragging(true);
          }}
          onPointerMove={onPointerMove}
          onPointerUp={stop}
          onPointerCancel={stop}
          onPointerLeave={() => setHover(null)}
          onKeyDown={onKeyDown}
        />
        {hover && hovered && (
          <div
            className="shot-relief-tip"
            style={{ transform: `translate(${hover.x}px, ${hover.y}px) translate(${hover.x > view().width / 2 ? "calc(-100% - 14px)" : "14px"}, -50%)` }}
          >
            <strong>Выстрел №{hovered.shotNumber}</strong>, {STATUS_LABELS[status(hovered.shotNumber)]}
            <br />
            {hovered.nm[hover.vertex].toFixed(2)} нм, интенсивность {hovered.value[hover.vertex].toExponential(2)}
          </div>
        )}
      </div>
      <p className="shot-relief-note">
        Каждая линия — один выстрел, ближе всех первый. По горизонтали длина волны в нм, в высоту{" "}
        {root ? "квадратный корень из интенсивности, чтобы были видны слабые линии" : "интенсивность в линейной шкале"}.
        Цвет показывает длину волны, невидимые ультрафиолет и инфракрасная область серые.
        {relief.hiddenNm !== undefined && ` Участок ${relief.hiddenNm.map((nm) => nm.toFixed(1).replace(".", ",")).join("–")} нм не показан: в нём одиночный выброс, который во много раз выше всех линий.`}
        {" "}Поворачивайте мышью, пальцем или стрелками.
      </p>
    </div>
  );
}
