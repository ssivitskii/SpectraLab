import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Data, Layout } from "plotly.js";
import { download, type SpectrumComparison } from "../api/client";
import { Chart } from "../components/Chart";
import { chartColors } from "../components/chartTheme";
import { Icon } from "../components/Icon";

const wavelength = new Intl.NumberFormat("ru", { maximumFractionDigits: 3 });
const score = new Intl.NumberFormat("ru", { maximumSignificantDigits: 4 });

export function ComparePlot({ result }: { result: SpectrumComparison }) {
  const [params, setParams] = useSearchParams();
  const difference = params.get("plot") === "difference";
  const nearMaximum = params.get("focus") === "maximum" && result.max_absolute_difference > 0;
  const [revision, setRevision] = useState(0);
  function setView(key: "plot" | "focus", value?: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true, preventScrollReset: true });
    if (key === "focus") setRevision(current => current + 1);
  }
  const traces = useMemo<Data[]>(() => {
    // All four columns have the same kept indices. Break Plotly traces at every
    // disjoint coverage interval, including on the difference view.
    const forPlot = (column: number[]) => {
      const points: (number | null)[] = [];
      result.segments.forEach(({ start_index, end_exclusive }, i) => {
        if (i > 0) points.push(null);
        for (let j = start_index; j < end_exclusive; j++) points.push(column[j]);
      });
      return points;
    };
    const x = forPlot(result.wavelength_nm);
    function trace(name: string, values: number[], color: string, dash: "dash" | "solid" = "solid"): Data {
      return {
        name, x, y: forPlot(values), type: "scatter", mode: "lines", connectgaps: false,
        line: { color, width: 2, dash },
        hovertemplate: "%{x:.3f} нм · %{y:.4f}<extra>%{fullData.name}</extra>",
      };
    }
    return difference
      ? [trace("A − B", result.difference, chartColors.reference)]
      : [trace("Спектр A", result.left_normalized, chartColors.observed),
         trace("Спектр B", result.right_normalized, chartColors.clean, "dash")];
  }, [result, difference]);

  const layout = useMemo<Partial<Layout>>(() => {
    const center = result.max_difference_wavelength_nm;
    const range: [number, number] | undefined = nearMaximum
      ? [Math.max(result.overlap_start_nm, center - 2), Math.min(result.overlap_end_nm, center + 2)]
      : undefined;
    return {
      separators: ", ",
      height: 345,
      margin: { l: 56, r: 16, t: 12, b: 56 },
      showlegend: false,
      uirevision: `${nearMaximum}-${revision}`,
      xaxis: { title: { text: "Длина волны, нм · вакуум" }, range, autorange: !range },
      yaxis: {
        title: { text: difference ? "Разность A − B" : "Нормированная интенсивность" },
        zeroline: difference, autorange: true, uirevision: String(difference),
      },
    };
  }, [result, nearMaximum, revision, difference]);

  const exportResult = () => download(
    `spectralab-compare-${result.left_id.slice(0, 8)}-${result.right_id.slice(0, 8)}.json`,
    JSON.stringify(result, null, 2), "application/json",
  );
  return (
    <>
      <section className="panel comparison-plot" aria-label="График сравнения">
        <header className="comparison-toolhead">
          <h2>Форма сигнала</h2>
          <div className="comparison-switch" role="group" aria-label="Вид графика">
            <button type="button" aria-pressed={!difference} onClick={() => setView("plot")}>Наложение</button>
            <button type="button" aria-pressed={difference} onClick={() => setView("plot", "difference")}>Разность A − B</button>
          </div>
        </header>
        <div className="comparison-legend">
          {difference ? <span className="compare-delta">A − B</span> : <>
            <span className="compare-a">Спектр A</span>
            <span className="compare-b">Спектр B</span>
          </>}
        </div>
        <Chart data={traces} layout={layout} label="Сравнение сигналов" />
        <div className="comparison-region">
          <div>
            <span className="muted">Максимальное |A − B|</span>
            <p><strong>{score.format(result.max_absolute_difference)}</strong>
              {result.max_absolute_difference > 0 && <> при <b>{wavelength.format(result.max_difference_wavelength_nm)} нм</b></>}
            </p>
          </div>
          <div className="comparison-actions">
            {result.max_absolute_difference > 0 && <button type="button" aria-pressed={nearMaximum}
              onClick={() => setView("focus", "maximum")}>
              <Icon name="search" size={16} />Увеличить расхождение
            </button>}
            <button type="button" onClick={() => setView("focus")}>
              Весь диапазон
            </button>
          </div>
        </div>
      </section>
      <section className="panel comparison-metrics" aria-label="Показатели сравнения">
        <div className="comparison-toolhead">
          <h2>Показатели сравнения</h2>
          <button type="button" onClick={exportResult}><Icon name="download" size={17} />Скачать сравнение</button>
        </div>
        <dl className="comparison-metric-grid">
          <div><dt>Корреляция формы</dt>
            <dd>{result.correlation == null ? "—" : score.format(result.correlation)}</dd>
            <small>{result.correlation == null ? "У одной или обеих кривых нет вариации" : "От −1 до +1"}</small></div>
          <div><dt>Ошибка формы (RMSE)</dt><dd>{score.format(result.normalized_rmse)}</dd>
            <small>Среднеквадратическое отклонение</small></div>
          <div><dt>Общее покрытие</dt><dd>{wavelength.format(result.covered_width_nm)} <span>нм</span></dd>
            <small>{wavelength.format(result.overlap_start_nm)}–{wavelength.format(result.overlap_end_nm)} нм · полос {result.segments.length}</small></div>
          <div><dt>Точки расчёта</dt><dd>{result.compared_points.toLocaleString("ru")}</dd>
            <small>{result.wavelength_nm.length < result.compared_points
              ? `На графике и в массивах JSON · ${result.wavelength_nm.length.toLocaleString("ru")}`
              : "Все точки представлены на графике и в JSON"}</small></div>
        </dl>
        <p className="comparison-method">
          Каждая кривая нормирована на собственный максимум |I| в общих полосах.
          Корреляция и RMSE учитывают ширину участков по длине волны. Эти показатели описывают сходство формы сигналов.
        </p>
        {(result.left_excluded_nm.length > 0 || result.right_excluded_nm.length > 0) && (
          <p className="comparison-method" role="note">
            Исключён одиночный отсчёт, который более чем в 20 раз выше остального сигнала
            (артефакт края детектора):{" "}
            {[
              ...result.left_excluded_nm.map(nm => `A — ${wavelength.format(nm)} нм`),
              ...result.right_excluded_nm.map(nm => `B — ${wavelength.format(nm)} нм`),
            ].join(", ")}.
            SHA-256 описывает полный исходный сигнал.
          </p>
        )}
      </section>
    </>
  );
}
