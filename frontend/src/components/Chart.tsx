import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { Data, Layout, PlotHoverEvent, PlotRelayoutEvent } from "plotly.js";
import { elementNames } from "../elementNames";
import { elementColor, groupMeasuredPeaks, peakWindow, type PeakSelection } from "./peakExamples";
import "./peak-chart.css";
import { ceilingAxisRange, displaySeries, spikeCeiling } from "./plotData";
import { chartColors, photonChartLayout } from "./chartTheme";
import { wavelengthToCss } from "../lib/spectralColor";
import { SpectrumNavigator } from "./SpectrumNavigator";
import type { Spectrum, Prediction } from "../api/client";
const emptyLayout: Partial<Layout> = {};
/** Thin band along the bottom of the plot: the perceived colour of each visible wavelength. */
const VISIBLE_BAND_STEP_NM = 5;
const visibleBand: NonNullable<Layout["shapes"]> = Array.from(
  { length: Math.ceil((750 - 380) / VISIBLE_BAND_STEP_NM) },
  (_, index) => {
    const start = 380 + index * VISIBLE_BAND_STEP_NM;
    return {
      type: "rect" as const,
      layer: "below" as const,
      xref: "x" as const,
      yref: "paper" as const,
      x0: start,
      x1: start + VISIBLE_BAND_STEP_NM,
      y0: 0,
      y1: 0.022,
      fillcolor: wavelengthToCss(start + VISIBLE_BAND_STEP_NM / 2, 0.55),
      line: { width: 0 },
    };
  },
);
const wavelengthFormat = new Intl.NumberFormat("ru", { minimumFractionDigits: 3, maximumFractionDigits: 4 });
/** Below this width the top legend collides with Plotly's tool buttons. */
const NARROW_CHART_PX = 520;
const isNarrowChart = (width: number) => width > 0 && width < NARROW_CHART_PX;

export function Chart({
  data,
  layout = emptyLayout,
  label = "График",
  onHover,
  onRelayout,
  onCursor,
}: {
  data: Data[];
  layout?: Partial<Layout>;
  label?: string;
  onHover?: (event: PlotHoverEvent) => void;
  onRelayout?: (event: PlotRelayoutEvent) => void;
  /** x value under the pointer anywhere in the plot area (null when outside). */
  onCursor?: (x: number | null) => void;
}) {
  const [crosshair, setCrosshair] = useState<{ left: number; top: number; height: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [engine, setEngine] = useState<typeof import("plotly.js") | null>(null);
  const [narrow, setNarrow] = useState(false);
  const hover = useRef(onHover);
  const relayout = useRef(onRelayout);
  hover.current = onHover;
  relayout.current = onRelayout;
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let active = true;
    let loaded: typeof import("plotly.js") | undefined;
    void import("plotly.js-basic-dist-min")
      .then(({ default: Plotly }) => {
        if (active) {
          loaded = Plotly;
          setEngine(Plotly);
        }
      })
      .catch(() => {
        if (active)
          setError(
            "Не удалось загрузить график. Данные доступны в таблице и экспорте.",
          );
      });
    setNarrow(isNarrowChart(node.clientWidth));
    const observer = new ResizeObserver(() => {
      setNarrow(isNarrowChart(node.clientWidth));
      if (loaded && node.classList.contains("js-plotly-plot"))
        void Promise.resolve(loaded.Plots.resize(node)).catch(() => {});
    });
    observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
      loaded?.purge(node);
    };
  }, []);
  useEffect(() => {
    const node = ref.current;
    if (!node || !engine) return;
    let cancelled = false;
    void engine
      .react(node, data, photonChartLayout(layout, { narrow }), {
        responsive: true,
        displaylogo: false,
        scrollZoom: true,
        modeBarButtonsToRemove: ["lasso2d", "select2d"],
        toImageButtonOptions: { format: "png", filename: "spectralab" },
      })
      .then(() => {
        if (!cancelled) {
          const plot = node as unknown as {
            removeAllListeners?: (name: string) => void;
            on?: {
              (
                name: "plotly_hover",
                callback: (event: PlotHoverEvent) => void,
              ): void;
              (
                name: "plotly_relayout",
                callback: (event: PlotRelayoutEvent) => void,
              ): void;
            };
          };
          plot.removeAllListeners?.("plotly_hover");
          plot.removeAllListeners?.("plotly_relayout");
          plot.on?.("plotly_hover", (event) => hover.current?.(event));
          plot.on?.("plotly_relayout", (event) => relayout.current?.(event));
        }
      })
      .catch(() => {
        if (!cancelled)
          setError(
            "Не удалось загрузить график. Данные доступны в таблице и экспорте.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [data, layout, engine, narrow]);
  const track = (clientX: number, clientY: number) => {
    const node = ref.current as (HTMLDivElement & { _fullLayout?: PlotGeometry }) | null;
    const xaxis = node?._fullLayout?.xaxis, yaxis = node?._fullLayout?.yaxis;
    if (!node || !onCursor || !xaxis?.range || !yaxis) return;
    const rect = node.getBoundingClientRect();
    const px = clientX - rect.left - xaxis._offset;
    const py = clientY - rect.top - yaxis._offset;
    if (px < 0 || px > xaxis._length || py < 0 || py > yaxis._length) {
      setCrosshair(null);
      onCursor(null);
      return;
    }
    const [low, high] = xaxis.range.map(Number);
    setCrosshair({ left: xaxis._offset + px, top: yaxis._offset, height: yaxis._length });
    onCursor(low + (px / xaxis._length) * (high - low));
  };
  return (
    <div className="chart" role="region" aria-label={label}
      onMouseMove={onCursor ? (event) => track(event.clientX, event.clientY) : undefined}
      onMouseLeave={onCursor ? () => { setCrosshair(null); onCursor(null); } : undefined}>
      {error && <p role="alert">{error}</p>}
      <div ref={ref} className="chart-plot" />
      {crosshair && <span className="chart-crosshair" aria-hidden="true"
        style={{ transform: `translateX(${crosshair.left}px)`, top: crosshair.top, height: crosshair.height }} />}
    </div>
  );
}
/** Subset of Plotly's computed layout used to map the pointer to axis values. */
type PlotGeometry = {
  xaxis?: { range?: [number | string, number | string]; _offset: number; _length: number };
  yaxis?: { _offset: number; _length: number };
};
/** Matched reference line within 2 nm of the hovered wavelength, if any. */
function nearestLine(prediction: Prediction | undefined, nm: number | null) {
  if (!prediction || nm == null) return null;
  let best: { element: string; nm: number } | null = null;
  let distance = 2;
  for (const line of prediction.matched_reference_lines) {
    const gap = Math.abs(line.wavelength_nm - nm);
    if (gap <= distance) { distance = gap; best = { element: line.element, nm: line.wavelength_nm }; }
  }
  return best;
}

export function SpectrumChart({
  spectrum,
  prediction,
  units = "nm",
  medium,
  presentation = false,
  selectedLine,
  onSelectLine,
}: {
  spectrum: Spectrum;
  prediction?: Prediction;
  units?: string;
  medium?: string;
  presentation?: boolean;
  selectedLine?: PeakSelection | null;
  onSelectLine?: (selection: PeakSelection | null) => void;
}) {
  const [references, setReferences] = useState(true),
    [clean, setClean] = useState(true),
    [element, setElement] = useState(""),
    [page, setPage] = useState(0),
    [active, setActive] = useState<number | null>(null);
  const [range, setRange] = useState<[number, number] | undefined>(),
    [reset, setReset] = useState(0),
    [dragmode, setDragmode] = useState<"zoom" | "pan">("zoom"),
    [hoverNm, setHoverNm] = useState<number | null>(null);
  const axisUnits = spectrum.units ?? units;
  const displayUnits = axisUnits === "nm" ? "нм" : axisUnits;
  const wavelengthMedium = spectrum.wavelength_medium ?? spectrum.parameters.wavelength_medium ?? medium;
  const displayMedium =
    wavelengthMedium === "vacuum"
      ? "вакуум"
      : wavelengthMedium === "air"
        ? "воздух"
        : wavelengthMedium;
  const [localSelection, setLocalSelection] = useState<{ prediction: Prediction; selection: PeakSelection }>();
  const groups = useMemo(() => groupMeasuredPeaks(spectrum, prediction), [spectrum, prediction]);
  const selection = selectedLine === undefined
    ? (localSelection?.prediction === prediction ? localSelection?.selection : null)
    : selectedLine;
  const group = selection && groups.get(selection.symbol);
  const focus = group && ((selection.lineIndex != null && group.lines[selection.lineIndex]) || group.strongest);
  const zoom = useMemo(() => focus ? peakWindow(spectrum, focus) : undefined, [focus, spectrum]);
  const [draft, setDraft] = useState<{ from: string; to: string; symbol?: string }>();
  const editing = draft && draft.symbol === focus?.line.element;
  const from = editing ? draft.from : String(zoom?.[0] ?? range?.[0] ?? spectrum.wavelength_nm[0]);
  const to = editing ? draft.to : String(zoom?.[1] ?? range?.[1] ?? spectrum.wavelength_nm.at(-1));
  const validRange =
    from.trim() !== "" &&
    to.trim() !== "" &&
    Number.isFinite(Number(from)) &&
    Number.isFinite(Number(to)) &&
    Number(from) < Number(to);
  const lines = useMemo(
    () => (prediction?.matched_reference_lines ?? []).filter(
      (line) => !element || line.element === element,
    ),
    [prediction, element],
  );
  const shown = lines.slice(page * 50, (page + 1) * 50);

  function changeFocus(next: PeakSelection | null) {
    if (selectedLine === undefined) {
      setLocalSelection(prediction && next ? { prediction, selection: next } : undefined);
    }
    onSelectLine?.(next);
    setDraft(undefined);
    setRange(undefined);
    setActive(null);
    setReset((v) => v + 1);
  }

  function highlightLine(index: number) {
    if (focus) changeFocus(null);
    setActive(index);
  }

  const { data, yRange } = useMemo(() => {
    // At peak scale draw the original local samples, including the measured maximum.
    let start = 0;
    let end = spectrum.wavelength_nm.length;
    if (zoom && focus) {
      start = focus.index;
      end = start + 1;
      while (start > 0 && spectrum.wavelength_nm[start] >= zoom[0]) start--;
      while (end < spectrum.wavelength_nm.length && spectrum.wavelength_nm[end - 1] <= zoom[1]) end++;
    }
    const cut = (values: number[]) => zoom ? values.slice(start, end) : values;
    const wave = cut(spectrum.wavelength_nm);
    const intensity = cut(spectrum.intensity);
    // A lone artifact sample (e.g. the ChemCam edge pixel) must not flatten the whole signal.
    const ceiling = spikeCeiling(intensity);
    const yRange = ceiling === undefined
      ? undefined
      : ceilingAxisRange(intensity.reduce((a, b) => (Number.isFinite(b) ? Math.min(a, b) : a), ceiling), ceiling);
    const result: Data[] = [
      {
        ...displaySeries(wave, intensity),
        uid: "observed",
        name: "Наблюдаемый",
        type: "scatter",
        mode: "lines",
        line: { color: chartColors.observed, width: presentation ? 2.5 : 1.8 },
      },
    ];
    if (clean && spectrum.clean_signal)
      result.push({
        ...displaySeries(wave, cut(spectrum.clean_signal)),
        uid: "clean",
        name: "Чистый сигнал",
        type: "scatter",
        mode: "lines",
        line: { color: chartColors.clean, width: 1.3, dash: "dot" },
      });
    if (references && (focus || lines.length)) {
      const top = ceiling ?? intensity.reduce((a, b) => Math.max(a, b), 0);
      const referenceLines = focus ? [focus.line] : lines;
      const xs = referenceLines.flatMap(line => [line.wavelength_nm, line.wavelength_nm, null]);
      result.push({
        uid: "reference",
        x: xs,
        y: referenceLines.flatMap(() => [0, top, null]),
        customdata: referenceLines.flatMap((_, index) => [index, index, index]),
        text: referenceLines.flatMap(line => [line.element, line.element, line.element]),
        name: "Справочные линии",
        type: "scatter",
        mode: "lines",
        line: { color: chartColors.reference, width: focus ? 2 : 1, dash: "dot" },
        hovertemplate: "%{text} · %{x:.4f}<extra>Справочник</extra>",
      });
    }
    const marked = focus ? [focus] : [...groups.values()].map(item => item.strongest).filter(
      ({ line }) => !element || line.element === element,
    );
    if (marked.length) {
      result.push({
        uid: "observed-examples",
        x: marked.map(p => p.line.observed_peak_nm),
        y: marked.map(p => p.intensity),
        text: marked.map(p => p.line.element),
        type: "scatter",
        mode: "markers+text",
        name: "Сопоставленный пик",
        showlegend: false,
        textposition: "top center",
        cliponaxis: false,
        textfont: { size: presentation ? 18 : 15, color: chartColors.ink },
        marker: {
          size: presentation ? 12 : 9,
          color: marked.map(p => elementColor(p.line.element)),
          line: { color: chartColors.surface, width: 2 },
        },
        hovertemplate: "%{text} · %{x:.4f} нм<extra>Наблюдаемый пик</extra>",
      });
    }
    if (yRange && ceiling !== undefined) {
      const hidden = intensity.flatMap((value, i) => value > ceiling ? [i] : []);
      result.push({
        uid: "above-scale",
        x: hidden.map(i => wave[i]),
        y: hidden.map(() => yRange[1]),
        customdata: hidden.map(i => intensity[i]),
        type: "scatter",
        mode: "markers",
        name: "Выше шкалы",
        cliponaxis: false,
        marker: { symbol: "triangle-up", size: presentation ? 12 : 10, color: chartColors.active },
        hovertemplate: "%{x:.4f} · %{customdata:.3s}<extra>Отсчёт выше шкалы</extra>",
      });
    }
    return { data: result, yRange };
  }, [spectrum, clean, references, lines, groups, element, focus, zoom, presentation]);
  const layout = useMemo<Partial<Layout>>(
    () => ({
      dragmode,
      separators: ", ",
      ...(presentation && {
        height: undefined,
        font: { size: 15 },
        legend: { font: { size: 15 } },
        margin: { t: 55, l: 56, b: 52, r: 16 },
      }),
      xaxis: {
        title: {
          text: `Длина волны, ${displayUnits}${displayMedium ? ` · ${displayMedium}` : ""}`,
          font: { size: presentation ? 16 : 12 },
        },
        zeroline: false,
        tickfont: { size: presentation ? 15 : 12 },
        ...(zoom || range ? { range: zoom ?? range, autorange: false } : {}),
      },
      yaxis: {
        title: { text: "Интенсивность, усл. ед.", font: { size: presentation ? 16 : 12 } },
        tickfont: { size: presentation ? 15 : 12 },
        ...(yRange && { range: yRange, autorange: false }),
      },
      shapes: [
        ...(axisUnits === "nm" ? visibleBand : []),
        ...(!focus && references && active !== null && lines[active]
          ? [
              {
                type: "line" as const,
                x0: lines[active].wavelength_nm,
                x1: lines[active].wavelength_nm,
                y0: 0,
                y1: 1,
                yref: "paper" as const,
                line: { color: chartColors.active, width: 2 },
              },
            ]
          : []),
      ],
      uirevision: `${spectrum.spectrum_id}-${focus?.line.element ?? ""}-${focus?.line.wavelength_nm ?? ""}-${reset}`,
    }),
    [
      spectrum,
      yRange,
      axisUnits,
      displayUnits,
      displayMedium,
      focus,
      zoom,
      presentation,
      range,
      active,
      lines,
      reset,
      references,
      dragmode,
    ],
  );
  return (
    <div className={presentation ? "peak-presentation" : undefined}>
      {prediction && <section className="peak-outcome" aria-label="Краткий результат распознавания">
        <h3 className="peak-title">{prediction.detected_elements.length ? "Обнаружены элементы" : "Обнаружений нет"}</h3>
        {prediction.detected_elements.length > 0 && <div className="peak-choices" role="group" aria-label="Участок спектра">
          <button type="button" aria-pressed={!focus} onClick={() => changeFocus(null)}>Весь спектр</button>
          {prediction.detected_elements.map(symbol => {
            const style = { "--peak-color": elementColor(symbol) } as CSSProperties;
            const caption = <>
              <strong>{symbol}</strong>
              {presentation && elementNames[symbol] && <span className="peak-element-name">{elementNames[symbol]}</span>}
            </>;
            return groups.has(symbol) ? (
              <button type="button" key={symbol} style={style} aria-label={`Показать пик ${symbol}`}
                aria-pressed={focus?.line.element === symbol} onClick={() => { setReferences(true); changeFocus({ symbol }); }}>
                {caption}
              </button>
            ) : (
              <span className="peak-unmatched" key={symbol} style={style} title="Сопоставленный пик недоступен">
                {caption}<span className="muted">Нет пика</span>
              </span>
            );
          })}
        </div>}
        {!presentation && <a href="#recognition-results">Оценки и пороги</a>}
      </section>}
      <Chart
        data={data}
        layout={layout}
        label="Спектр образца"
        onCursor={setHoverNm}
        onRelayout={(event) => {
          if (event.dragmode === "zoom" || event.dragmode === "pan")
            setDragmode(event.dragmode);
          // Keep the navigator in step with zooming and panning on the plot itself.
          const changes = event as Record<string, unknown>;
          const low = changes["xaxis.range[0]"], high = changes["xaxis.range[1]"];
          if (typeof low === "number" && typeof high === "number") {
            if (focus) changeFocus(null);
            setRange(current => current && current[0] === low && current[1] === high ? current : [low, high]);
          } else if (changes["xaxis.autorange"] === true) {
            setRange(undefined);
          }
        }}
        onHover={(event) => {
          const point = event.points?.find(
            (p) => typeof p.customdata === "number",
          );
          if (!focus && point && typeof point.customdata === "number") {
            setActive(point.customdata);
            setPage(Math.floor(point.customdata / 50));
          }
        }}
      />
      {!presentation && spectrum.wavelength_nm.length > 1 && (
        <SpectrumNavigator
          wavelength={spectrum.wavelength_nm}
          intensity={spectrum.intensity}
          view={zoom ?? range}
          unitsLabel={displayUnits}
          hoverNm={hoverNm}
          nearest={nearestLine(prediction, hoverNm)}
          onChange={(next) => {
            if (!next) { changeFocus(null); return; }
            if (focus) changeFocus(null);
            setDraft(undefined);
            setRange(next);
          }}
        />
      )}
      {groups.size > 0 && !focus && (
        <section className="line-atlas" aria-label="Карта сопоставленных линий">
          <div className="line-atlas-heading">
            <h3>Карта сопоставленных линий</h3>
            <span>{spectrum.wavelength_nm[0]}–{spectrum.wavelength_nm.at(-1)} {displayUnits}</span>
          </div>
          <div className="line-atlas-grid">
            {prediction?.detected_elements.map(symbol => {
              const matches = groups.get(symbol);
              if (!matches) return null;
              const start = spectrum.wavelength_nm[0];
              const span = spectrum.wavelength_nm[spectrum.wavelength_nm.length - 1] - start;
              return <button type="button" className="line-atlas-card" key={symbol}
                aria-label={`Изучить линии ${symbol}`}
                style={{ "--peak-color": elementColor(symbol) } as CSSProperties}
                onClick={() => { setReferences(true); changeFocus({ symbol }); }}>
                <span><b>{symbol}</b><span>Линий · {matches.lines.length}</span></span>
                <span className="line-ruler" aria-hidden="true">
                  {matches.lines.map(({ line }, index) =>
                    <i key={index} style={{ left: `${span > 0 ? 100 * (line.wavelength_nm - start) / span : 0}%` }} />)}
                </span>
              </button>;
            })}
          </div>
        </section>
      )}
      {focus && <dl className="peak-values" aria-label={`Пик ${focus.line.element}`} aria-live="polite">
        <div><dt>Справочная линия</dt><dd>{wavelengthFormat.format(focus.line.wavelength_nm)} нм</dd></div>
        <div><dt>Наблюдаемый пик</dt><dd>{wavelengthFormat.format(focus.line.observed_peak_nm)} нм</dd></div>
        <div><dt>Расхождение |Δλ|</dt><dd>{wavelengthFormat.format(focus.line.delta_nm)} нм</dd></div>
      </dl>}
      {focus && group && group.lines.length > 1 && (
        <label className="atlas-line-picker">
          Справочная линия {focus.line.element}
          <select aria-label={`Выбрать линию ${focus.line.element}`} value={group.lines.indexOf(focus)}
            onChange={event => {
              setReferences(true);
              changeFocus({ symbol: focus.line.element, lineIndex: Number(event.target.value) });
            }}>
            {group.lines.map(({ line }, index) =>
              <option key={index} value={index}>{wavelengthFormat.format(line.wavelength_nm)} нм</option>)}
          </select>
        </label>
      )}
      {!presentation && <details className="chart-settings">
        <summary>Настройки графика</summary>
        <div className="chart-toolbar">
          <div className="chart-modes" role="group" aria-label="Режим графика">
            <button
              type="button"
              className="chart-mode"
              aria-pressed={dragmode === "zoom"}
              onClick={() => setDragmode("zoom")}
              title="Выделите область мышью или задайте диапазон ниже"
            >
              <svg
                viewBox="0 0 20 20"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <circle cx="8.5" cy="8.5" r="5.5" />
                <path d="m13 13 4 4M8.5 6v5M6 8.5h5" />
              </svg>
              Масштаб
            </button>
            <button
              type="button"
              className="chart-mode"
              aria-pressed={dragmode === "pan"}
              onClick={() => setDragmode("pan")}
              title="Перемещайте видимый участок спектра"
            >
              <svg
                viewBox="0 0 20 20"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <path d="M10 2v16M2 10h16M7 5l3-3 3 3M7 15l3 3 3-3M5 7l-3 3 3 3M15 7l3 3-3 3" />
              </svg>
              Перемещение
            </button>
          </div>
          <div className="chart-layers" role="group" aria-label="Слои спектра">
            {spectrum.clean_signal && (
              <label className="chart-switch">
                <input
                  type="checkbox"
                  checked={clean}
                  onChange={(e) => setClean(e.target.checked)}
                />
                Чистый сигнал
              </label>
            )}
            {prediction && (
              <label className="chart-switch">
                <input
                  type="checkbox"
                  checked={references}
                  onChange={(e) => setReferences(e.target.checked)}
                />
                Справочные линии ({focus ? 1 : lines.length})
              </label>
            )}
          </div>
        </div>
        <form
          className="range-controls"
          onSubmit={(event) => {
            event.preventDefault();
            if (validRange) {
              changeFocus(null);
              setRange([Number(from), Number(to)]);
            }
          }}
        >
          <div className="range-fields" role="group" aria-label="Диапазон спектра">
            <label>
              От, {displayUnits}
              <input
                aria-label="Начало диапазона"
                type="number"
                value={from}
                onChange={(e) => setDraft({ symbol: focus?.line.element, from: e.target.value, to })}
                step="any"
                required
              />
            </label>
            <label>
              До, {displayUnits}
              <input
                aria-label="Конец диапазона"
                type="number"
                value={to}
                onChange={(e) => setDraft({ symbol: focus?.line.element, from, to: e.target.value })}
                min={Number(from)}
                step="any"
                required
              />
            </label>
          </div>
          <div className="range-actions">
            <button type="submit" disabled={!validRange}>
              Показать диапазон
            </button>
            <button
              type="button"
              onClick={() => changeFocus(null)}
            >
              Сбросить масштаб
            </button>
          </div>
        </form>
        {spectrum.wavelength_nm.length > 4000 && (
          <p className="muted chart-note">
            График показывает огибающую максимумов и минимумов (до 4 000 точек).
            Распознавание и экспорт используют все{" "}
            {spectrum.wavelength_nm.length.toLocaleString("ru")} точек.
          </p>
        )}
      </details>}
      {!presentation && prediction && (
        <details className="reference-lines">
          <summary>Таблица справочных линий ({lines.length})</summary>
          <label className="reference-filter">
            Фильтр элемента
            <select
              aria-label="Фильтр справочных линий"
              value={element}
              onChange={(e) => {
                if (focus) changeFocus(null);
                setElement(e.target.value);
                setPage(0);
                setActive(null);
              }}
            >
              <option value="">Все элементы</option>
              {[
                ...new Set(
                  prediction.matched_reference_lines.map((l) => l.element),
                ),
              ].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <p className="muted">
            Фокус на строке выделяет линию на графике; наведение на справочную
            линию выбирает строку. Диагностика не объясняет решение модели.
          </p>
          <div
            className="table-scroll"
            tabIndex={0}
            aria-label="Справочные и наблюдаемые линии"
          >
            <table>
              <thead>
                <tr>
                  <th>Элемент</th>
                  <th>Справочная, {displayUnits}</th>
                  <th>Наблюдаемая, {displayUnits}</th>
                  <th>Δ, {displayUnits}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((line, index) => (
                  <tr
                    key={`${line.element}-${line.wavelength_nm}-${index}`}
                    className={
                      active === page * 50 + index ? "line-active" : ""
                    }
                  >
                    <th>
                      <button
                        type="button"
                        onFocus={() => highlightLine(page * 50 + index)}
                        onClick={() => highlightLine(page * 50 + index)}
                        aria-pressed={active === page * 50 + index}
                        aria-label={`Выделить ${line.element} ${line.wavelength_nm}`}
                      >
                        {line.element}
                      </button>
                    </th>
                    <td>{line.wavelength_nm.toFixed(4)}</td>
                    <td>{line.observed_peak_nm.toFixed(4)}</td>
                    <td>{line.delta_nm.toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!lines.length && <p>Сопоставленных линий нет.</p>}
          <div className="actions">
            <button disabled={!page} onClick={() => setPage((p) => p - 1)}>
              Предыдущие линии
            </button>
            <span>
              Страница {page + 1} из {Math.max(1, Math.ceil(lines.length / 50))}
            </span>
            <button
              disabled={(page + 1) * 50 >= lines.length}
              onClick={() => setPage((p) => p + 1)}
            >
              Следующие линии
            </button>
          </div>
        </details>
      )}
    </div>
  );
}
