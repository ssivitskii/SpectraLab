import { useId, useMemo, type CSSProperties } from "react";
import { spectralStops, wavelengthToCss } from "../lib/spectralColor";
import {
  END, heroLines as lines, heroX as x, igniteAt, type HeroLine, PLOT_BOTTOM, PLOT_TOP, RIBBON_H, RIBBON_Y, START, WIDTH,
} from "../lib/spectralHero";
import { elementColor } from "./peakExamples";
import "./SpectralHero.css";

const signalAt = (nm: number) => Math.min(1.05, lines.reduce((sum, line) => sum + line.height * Math.exp(-(((nm - line.nm) / 0.9) ** 2)), 0));

function emissionPath(): string {
  const points: string[] = [];
  const height = PLOT_BOTTOM - PLOT_TOP;
  for (let nm = START; nm <= END; nm += 0.6) {
    let signal = 0.025 + 0.012 * Math.sin(nm * 1.7) * Math.sin(nm * 0.31);
    for (const line of lines) signal += line.height * Math.exp(-(((nm - line.nm) / 0.9) ** 2));
    const y = PLOT_BOTTOM - Math.min(signal, 1.05) * height;
    points.push(`${x(nm).toFixed(1)},${y.toFixed(1)}`);
  }
  return `M${points.join("L")}`;
}

const ticks = [400, 500, 600, 700, 800];
/** The strongest line of each element carries its symbol. */
const labelled: HeroLine[] = (["Fe", "Na", "H"] as const).map(
  (element) => lines.filter((line) => line.element === element).sort((a, b) => b.height - a.height)[0],
);

export function SpectralHero() {
  const id = useId().replace(/:/g, "");
  const path = useMemo(emissionPath, []);
  const stops = useMemo(() => spectralStops(380, 750, 30), []);
  const ribbonStart = x(380);
  const ribbonWidth = x(750) - ribbonStart;

  return (
    <figure className="spectral-hero" aria-label="Схема эмиссионных линий водорода, натрия и железа из учебного справочника на шкале 350–800 нм">
      <svg viewBox={`0 0 ${WIDTH} 214`} aria-hidden="true" focusable="false" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id={`${id}-visible`} x1="0" x2="1" y1="0" y2="0">
            {stops.map((stop) => <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />)}
          </linearGradient>
          <linearGradient id={`${id}-scan`} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#67d5db" stopOpacity="0" />
            <stop offset=".85" stopColor="#67d5db" stopOpacity=".22" />
            <stop offset="1" stopColor="#e4edf1" stopOpacity=".9" />
          </linearGradient>
          <linearGradient id={`${id}-area`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#67d5db" stopOpacity=".28" />
            <stop offset="1" stopColor="#67d5db" stopOpacity="0" />
          </linearGradient>
          <filter id={`${id}-glow`} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3.2" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <clipPath id={`${id}-reveal`}>
            <rect className="spectral-hero-reveal" x="0" y="0" width={WIDTH} height="214" />
          </clipPath>
        </defs>

        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} className="spectral-hero-grid" x1="0" x2={WIDTH} y1={PLOT_BOTTOM - f * (PLOT_BOTTOM - PLOT_TOP)} y2={PLOT_BOTTOM - f * (PLOT_BOTTOM - PLOT_TOP)} />
        ))}

        <g clipPath={`url(#${id}-reveal)`}>
          <path className="spectral-hero-area" d={`${path}L${WIDTH},${PLOT_BOTTOM}L0,${PLOT_BOTTOM}Z`} fill={`url(#${id}-area)`} />
          <path className="spectral-hero-signal" d={path} filter={`url(#${id}-glow)`} />
        </g>

        <rect className="spectral-hero-continuum" x={ribbonStart} y={RIBBON_Y} width={ribbonWidth} height={RIBBON_H} rx="3" fill={`url(#${id}-visible)`} />
        <rect className="spectral-hero-ribbon-frame" x="0.5" y={RIBBON_Y + 0.5} width={WIDTH - 1} height={RIBBON_H - 1} rx="3" />

        {lines.map((line) => {
          const style = { "--line-color": wavelengthToCss(line.nm), animationDelay: `${igniteAt(line.nm)}s` } as CSSProperties;
          const top = PLOT_BOTTOM - line.height * (PLOT_BOTTOM - PLOT_TOP);
          return (
            <g key={line.nm} className="spectral-hero-line" style={style}>
              <line className="spectral-hero-drop" x1={x(line.nm)} x2={x(line.nm)} y1={top + 6} y2={RIBBON_Y} />
              <rect className="spectral-hero-emission" x={x(line.nm) - 1.2} y={RIBBON_Y - 3} width="2.4" height={RIBBON_H + 6} rx="1.2" filter={`url(#${id}-glow)`} />
            </g>
          );
        })}

        {labelled.map((line) => (
          <text key={line.nm} className="spectral-hero-label" x={x(line.nm)} y={PLOT_BOTTOM - signalAt(line.nm) * (PLOT_BOTTOM - PLOT_TOP) - 9}
            style={{ fill: elementColor(line.element), animationDelay: `${igniteAt(line.nm) + 0.1}s` }}>
            {line.element}
          </text>
        ))}

        <rect className="spectral-hero-scan" x="-90" y="0" width="90" height={RIBBON_Y + RIBBON_H + 4} fill={`url(#${id}-scan)`} />

        {ticks.map((tick) => (
          <g key={tick} className="spectral-hero-tick">
            <line x1={x(tick)} x2={x(tick)} y1={RIBBON_Y + RIBBON_H + 2} y2={RIBBON_Y + RIBBON_H + 6} />
            <text x={x(tick)} y={RIBBON_Y + RIBBON_H + 20} textAnchor={tick === END ? "end" : "middle"}>{tick === END ? "800 нм" : tick}</text>
          </g>
        ))}
      </svg>
      <figcaption>Схема по учебному справочнику demo_fixture, высоты условные</figcaption>
    </figure>
  );
}
