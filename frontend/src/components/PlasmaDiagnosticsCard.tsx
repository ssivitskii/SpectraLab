import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Data, Layout } from "plotly.js";
import { api, type PlasmaElement, type PlasmaDiagnosticsResponse } from "../api/client";
import { Chart } from "./Chart";
import { chartColors, photonChartLayout } from "./chartTheme";
import { Icon } from "./Icon";
import { Loading } from "./Feedback";
import "./research-cards.css";

const lineStatusLabels = {
  accepted: "Пригодна",
  no_peak_coverage: "Нет отсчётов в окне линии",
  unresolved_peak: "Недостаточно отсчётов вокруг центра",
  missing_background: "Фон измерен не с обеих сторон",
  no_signal: "Нет сигнала над фоном",
  low_snr: "Слишком слабый сигнал на фоне шума",
};

export function PlasmaDiagnosticsCard({
  spectrumId,
  wavelengthNm,
  intensity,
  medium = "vacuum",
  element, onElementChange, fwhm, onFwhmChange,
}: {
  spectrumId?: string;
  wavelengthNm?: number[];
  intensity?: number[];
  medium?: string;
  element?: PlasmaElement;
  onElementChange?: (element: PlasmaElement) => void;
  fwhm?: number;
  onFwhmChange?: (width: number) => void;
}) {
  const [localElement, setLocalElement] = useState<PlasmaElement>("auto");
  const [localFwhm, setLocalFwhm] = useState(0.1);
  const selectedElement = element ?? localElement;
  const setSelectedElement = onElementChange ?? setLocalElement;
  const fwhmNm = fwhm ?? localFwhm;
  const setFwhmNm = onFwhmChange ?? setLocalFwhm;
  const [showTable, setShowTable] = useState<boolean>(false);

  const isEnabled = Boolean(
    spectrumId || (wavelengthNm && intensity && wavelengthNm.length >= 10),
  );

  const query = useQuery<PlasmaDiagnosticsResponse>({
    queryKey: [
      "plasmaDiagnostics",
      spectrumId,
      selectedElement,
      fwhmNm,
      medium,
      spectrumId ? null : wavelengthNm,
      spectrumId ? null : intensity,
    ],
    queryFn: ({ signal }) =>
      api.plasmaDiagnostics(
        {
          spectrum_id: spectrumId ?? null,
          wavelength_nm: spectrumId ? null : (wavelengthNm ?? null),
          intensity: spectrumId ? null : (intensity ?? null),
          element: selectedElement,
          instrumental_fwhm_nm: fwhmNm,
          medium: (medium === "air" ? "air" : "vacuum") as "air" | "vacuum",
        },
        { signal },
      ),
    enabled: isEnabled,
    staleTime: 60_000,
  });

  const data = query.data;
  const boltzmann = data?.boltzmann;
  const stark = data?.stark;
  const mcwhirter = data?.mcwhirter;
  const summary = data?.summary;

  const chartTraces = useMemo<Data[]>(() => {
    if (!boltzmann || !boltzmann.points || boltzmann.points.length === 0) {
      return [];
    }

    const points = boltzmann.points;
    const xPoints = points.map((p) => p.ek_ev);
    const yPoints = points.map((p) => p.y_value);
    const hoverText = points.map(
      (p) =>
        `λ: ${p.wavelength_nm.toFixed(2)} нм<br>` +
        `E<sub>k</sub>: ${p.ek_ev.toFixed(2)} эВ (E<sub>i</sub>: ${p.ei_ev.toFixed(2)} эВ)<br>` +
        `g<sub>k</sub>: ${p.gk}, A<sub>ki</sub>: ${p.aki.toExponential(2)} с⁻¹<br>` +
        `ln(Iλ/gA): ${p.y_value.toFixed(2)}<br>` +
        `Невязка: ${p.residual >= 0 ? "+" : ""}${p.residual.toFixed(2)}`,
    );

    const scatterTrace: Data = {
      x: xPoints,
      y: yPoints,
      text: hoverText,
      hoverinfo: "text",
      mode: "markers",
      type: "scatter",
      name: `Линии ${boltzmann.element} ${boltzmann.ion_stage === 1 ? "I" : "II"}`,
      marker: {
        color: chartColors.observed,
        size: 9,
        line: { color: chartColors.ink, width: 1.5 },
      },
    };

    // Regression line
    const minX = Math.min(...xPoints) - 0.2;
    const maxX = Math.max(...xPoints) + 0.2;
    const lineX = [minX, maxX];
    const lineY = lineX.map((x) => boltzmann.slope * x + boltzmann.intercept);

    const lineTrace: Data = {
      x: lineX,
      y: lineY,
      mode: "lines",
      type: "scatter",
      name: boltzmann.temperature_k == null
        ? `Отклонённая регрессия (R² = ${boltzmann.r_squared.toFixed(3)})`
        : `Регрессия (T = ${Math.round(boltzmann.temperature_k)} K, R² = ${boltzmann.r_squared.toFixed(3)})`,
      line: {
        color: chartColors.reference,
        width: 2.2,
        dash: "solid",
      },
      hoverinfo: "name",
    };

    return [lineTrace, scatterTrace];
  }, [boltzmann]);

  const chartLayout = useMemo<Partial<Layout>>(() => {
    const base = photonChartLayout({});
    return {
      ...base,
      title: undefined,
      xaxis: {
        ...base.xaxis,
        title: { text: "Энергия верхнего уровня E<sub>k</sub> (эВ)" },
      },
      yaxis: {
        ...base.yaxis,
        title: { text: "ln( I<sub>ki</sub> · λ<sub>ki</sub> / g<sub>k</sub> A<sub>ki</sub> )" },
      },
      showlegend: true,
      legend: {
        orientation: "h",
        y: 1.15,
        x: 0,
        font: { color: chartColors.muted, size: 11 },
      },
      margin: { t: 36, r: 16, b: 45, l: 56 },
    };
  }, []);

  return (
    <section className="card card-stacked" data-testid="plasma-diagnostics-card">
      <header className="card-header">
        <div className="module-title">
          <Icon name="flame" className="icon-accent" size={22} />
          <div>
            <h3>Температура и плотность плазмы</h3>
            <span className="module-subtitle">
              Температура — по графику Больцмана, плотность электронов — по ширине линии H<sub>α</sub>. Критерий МакВиртера показывает, применима ли модель равновесной плазмы (LTE).
            </span>
          </div>
        </div>

        <div className="module-tools">
          <div className="inline-field">
            <label htmlFor="plasma-fwhm-select">
              Ширина линии прибора:
            </label>
            <select
              id="plasma-fwhm-select"
              className="select-compact"
              value={fwhmNm}
              onChange={(e) => setFwhmNm(Number(e.target.value))}
            >
              <option value={0.05}>0.05 нм</option>
              <option value={0.10}>0.10 нм</option>
              <option value={0.20}>0.20 нм</option>
            </select>
          </div>

          <div className="inline-field">
            <label>Элемент:</label>
            <div className="segmented-control" role="group" aria-label="Выбор элемента">
              {(["auto", "Fe", "Ti", "Mg", "Ca"] as const).map((el) => (
                <button
                  key={el}
                  type="button"
                  className={`button button-small ${selectedElement === el ? "button-active" : ""}`}
                  onClick={() => setSelectedElement(el)}
                >
                  {el === "auto" ? "Авто" : `${el} I`}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {query.isPending && (
        <div className="center-state">
          <Loading>Расчёт параметров плазмы...</Loading>
        </div>
      )}

      {query.isError && (
        <div className="notice notice-error" data-testid="plasma-error">
          <span>Не удалось выполнить расчёт физических параметров плазмы.</span>
        </div>
      )}

      {query.isSuccess && summary && (
        <div className="stack">
          {/* Key Metrics Row */}
          <div className="metric-grid">
            {/* Te Card */}
            <div className="metric-box">
              <span className="metric-label">Температура T<sub>e</sub> (Больцман)</span>
              {summary.diagnostics_ready && boltzmann && boltzmann.temperature_k != null && boltzmann.temperature_uncertainty_k != null ? (
                <>
                  <div className="metric-value">
                    {Math.round(boltzmann.temperature_k).toLocaleString("ru-RU")}{" "}
                    <span className="metric-unit">
                      ± {Math.round(boltzmann.temperature_uncertainty_k).toLocaleString("ru-RU")} K
                    </span>
                  </div>
                  <div className="cluster">
                    <span className={`badge ${boltzmann.status === "valid" ? "badge-success" : "badge-warning"}`}>
                      {boltzmann.status === "valid" ? "LTE оценка" : "Слабая сходимость"}
                    </span>
                    <span className="badge badge-neutral">R² = {boltzmann.r_squared.toFixed(3)}</span>
                    <span className="badge badge-neutral">{boltzmann.points.length} линий ({boltzmann.element})</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="metric-value is-empty">—</div>
                  <span className="metric-note">
                    {boltzmann?.status_message || "Недостаточно неперекрытых линий"}
                  </span>
                </>
              )}
            </div>

            {/* ne Card */}
            <div className="metric-box">
              <span className="metric-label">Плотность электронов n<sub>e</sub></span>
              {stark && stark.status === "detected" && stark.electron_density_cm3 != null && stark.stark_fwhm_nm != null ? (
                <>
                  <div className="metric-value">
                    {stark.electron_density_cm3.toExponential(2)}{" "}
                    <span className="metric-unit">см⁻³</span>
                  </div>
                  <div className="cluster">
                    <span className="badge badge-success">Штарк H<sub>α</sub></span>
                    <span className="badge badge-neutral">Штарковская ширина {stark.stark_fwhm_nm.toFixed(2)} нм</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="metric-value is-empty">—</div>
                  <span className="metric-note">
                    {stark?.status_message || "H-alpha вне диапазона спектрометра"}
                  </span>
                </>
              )}
            </div>

            {/* McWhirter Criterion Card */}
            <div className="metric-box">
              <span className="metric-label">Критерий МакВиртера (LTE)</span>
              {mcwhirter && mcwhirter.min_electron_density_cm3 > 0 ? (
                <>
                  <div className="metric-value metric-value-sm">
                    {mcwhirter.criterion_satisfied === true ? (
                      <span className="status-success">Выполнен</span>
                    ) : mcwhirter.criterion_satisfied === false ? (
                      <span className="status-danger">Не выполнен</span>
                    ) : (
                      <span className="text-muted">Требует n<sub>e</sub></span>
                    )}
                  </div>
                  <span className="metric-note">
                    Мин. n<sub>e</sub>: {mcwhirter.min_electron_density_cm3.toExponential(2)} см⁻³
                  </span>
                </>
              ) : (
                <>
                  <div className="metric-value is-empty">—</div>
                  <span className="metric-note">Необходима температура Te</span>
                </>
              )}
            </div>
          </div>

          {stark?.observed_fwhm_nm != null && stark.left_half_max_nm != null && stark.right_half_max_nm != null && (
            <p className="muted">
              Hα на полувысоте: {stark.left_half_max_nm.toFixed(3)}–{stark.right_half_max_nm.toFixed(3)} нм.
              Измеренная ширина {stark.observed_fwhm_nm.toFixed(3)} нм, аппаратная {stark.instrumental_fwhm_nm.toFixed(2)} нм.
            </p>
          )}
          {Boolean(summary.line_checks?.length) && (
            <details>
              <summary>Отбор линий {summary.element} · {summary.boltzmann_points_count} из {summary.line_checks?.length}</summary>
              <div className="table-scroll"><table className="data-table">
                <thead><tr><th className="num">λ, нм</th><th>Результат</th><th className="num">Сигнал/шум</th></tr></thead>
                <tbody>{summary.line_checks?.map(line => (
                  <tr key={line.wavelength_nm}>
                    <td className="num">{line.wavelength_nm.toFixed(3)}</td>
                    <td>{lineStatusLabels[line.status]}</td>
                    <td className="num">{line.snr?.toFixed(1) ?? "—"}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </details>
          )}

          {/* Boltzmann Chart */}
          {boltzmann && boltzmann.points && boltzmann.points.length > 0 && (
            <div className="inset">
              <div className="inset-heading">
                <span>
                  График Больцмана для {boltzmann.element} I
                </span>
                <button
                  type="button"
                  className="button button-small button-ghost"
                  onClick={() => setShowTable(!showTable)}
                >
                  <Icon name={showTable ? "chevronDown" : "sliders"} size={14} />
                  {showTable ? "Скрыть таблицу линий" : `Показать линии (${boltzmann.points.length})`}
                </button>
              </div>

              <div className="chart-box">
                <Chart data={chartTraces} layout={chartLayout} label="График Больцмана" />
              </div>

              {/* Table of Points */}
              {showTable && (
                <div className="table-scroll scroll-area">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th className="num">λ (нм)</th>
                        <th className="num">E<sub>k</sub> (эВ)</th>
                        <th className="num">E<sub>i</sub> (эВ)</th>
                        <th className="num">g<sub>k</sub></th>
                        <th className="num">A<sub>ki</sub> (с⁻¹)</th>
                        <th className="num">I<sub>net</sub></th>
                        <th className="num">Невязка</th>
                      </tr>
                    </thead>
                    <tbody>
                      {boltzmann.points.map((p, idx) => (
                        <tr key={idx}>
                          <td className="num">{p.wavelength_nm.toFixed(2)}</td>
                          <td className="num">{p.ek_ev.toFixed(2)}</td>
                          <td className="num">{p.ei_ev.toFixed(2)}</td>
                          <td className="num">{p.gk}</td>
                          <td className="num">{p.aki.toExponential(2)}</td>
                          <td className="num">{p.net_intensity.toExponential(2)}</td>
                          <td className={Math.abs(p.residual) > 0.5 ? "num status-warning" : "num"}>
                            {p.residual >= 0 ? "+" : ""}{p.residual.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
