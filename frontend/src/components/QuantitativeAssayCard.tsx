import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  api,
  type QuantitativePredictionDto,
  type QuantitativeReportResponse,
} from "../api/client";
import { ApplicabilityDomainChart } from "./ApplicabilityDomainChart";
import { Loading } from "./Feedback";
import { Icon } from "./Icon";
import { assayCheck, domainStatus, oxideLabels } from "../lib/assayValidation";
import { OxideCheck } from "./OxideCheck";
import type { CertifiedSample } from "../lib/realSample";
import "./research-cards.css";

function formatSpeciesDisplay(species: string): string {
  return oxideLabels[species]?.display ?? species;
}

function formatSpeciesName(species: string): string {
  return oxideLabels[species]?.name ?? "";
}

function getStatusBadge(status: QuantitativePredictionDto["status"]) {
  const { label, badge } = domainStatus(status);
  return <span className={`badge ${badge}`}>{label}</span>;
}

export function QuantitativeAssayCard({
  spectrumId,
  wavelengthNm,
  intensity,
  medium = "vacuum",
  confidence,
  onConfidenceChange,
  certified,
}: {
  spectrumId?: string;
  wavelengthNm?: number[];
  intensity?: number[];
  medium?: string;
  confidence?: number;
  onConfidenceChange?: (level: number) => void;
  certified?: CertifiedSample;
}) {
  const [localConfidence, setLocalConfidence] = useState(0.95);
  const confidenceLevel = confidence ?? localConfidence;
  const setConfidenceLevel = onConfidenceChange ?? setLocalConfidence;
  const [showTable, setShowTable] = useState<boolean>(false);
  const [showPCA, setShowPCA] = useState<boolean>(false);

  const isEnabled = Boolean(
    spectrumId || (wavelengthNm && intensity && wavelengthNm.length >= 10),
  );

  const query = useQuery<QuantitativeReportResponse>({
    queryKey: [
      "quantitativePredict",
      spectrumId,
      confidenceLevel,
      medium,
      spectrumId ? null : wavelengthNm,
      spectrumId ? null : intensity,
    ],
    queryFn: ({ signal }) =>
      api.quantitativePredict(
        {
          spectrum_id: spectrumId ?? null,
          wavelength_nm: spectrumId ? null : (wavelengthNm ?? null),
          intensity: spectrumId ? null : (intensity ?? null),
          confidence_level: confidenceLevel,
          medium: (medium === "air" ? "air" : "vacuum") as "air" | "vacuum",
        },
        { signal },
      ),
    enabled: isEnabled,
    staleTime: 60_000,
  });

  const report = query.data;
  const isChecked = report?.predictions.some(
    (p) => p.value_wt_percent != null && assayCheck(report.model_version, p.species),
  );

  return (
    <section className="card card-stacked" data-testid="quantitative-assay-card">
      {/* Header */}
      <div className="module-header">
        <div className="module-title">
          <Icon name="flask" size={20} className="icon-accent" />
          <div>
            <h3>
              Состав образца: оксиды
            </h3>
            <span className="module-subtitle">
              Модель v4 по измерениям ChemCam LANL: PLS по всему спектру для SiO₂, Al₂O₃ и MgO, Ridge по линиям для FeOT, CaO и TiO₂. Оценка даётся, если спектр содержит нужные линии и похож на те, по которым обучали модель.
            </span>
          </div>
        </div>

        {/* Controls */}
        <div className="module-tools">
          <label htmlFor="confidence-select">
            Уровень доверия:
          </label>
          <select
            id="confidence-select"
            data-testid="confidence-select"
            className="select-compact"
            value={confidenceLevel}
            onChange={(e) => setConfidenceLevel(Number(e.target.value))}
          >
            <option value={0.9}>90%</option>
            <option value={0.95}>95% (обычный)</option>
            <option value={0.99}>99% (строже)</option>
          </select>
        </div>
      </div>

      {/* Loading state */}
      {query.isLoading && (
        <div className="center-state">
          <Loading>Считаем содержание оксидов и интервалы…</Loading>
        </div>
      )}

      {/* Error state */}
      {query.isError && (
        <div
          data-testid="quantitative-error"
          className="notice notice-error"
        >
          <Icon name="info" size={16} />
          <span>
            Ошибка количественной оценки:{" "}
            {query.error instanceof Error
              ? query.error.message
              : "Не удалось получить концентрации"}
          </span>
        </div>
      )}

      {/* Success Content */}
      {query.isSuccess && report && (
        <div className="stack">
          {/* Summary Banner */}
          <div className="inset cluster-between">
            <div className="cluster">
              <span className="text-small">
                {report.applicability_domain_summary}
              </span>
            </div>

            <div className="module-tools">
              <div className="metric-box">
                <span className="metric-label">
                  Сумма оценённых оксидов:
                </span>
                <span className="metric-value metric-value-sm">
                  {(report.total_detected_mass_wt_percent?.toFixed(2) ?? "—")} мас.%
                </span>
              </div>
              <button
                type="button"
                data-testid="toggle-pca-btn"
                className="button button-small button-ghost"
                onClick={() => setShowPCA(!showPCA)}
              >
                <Icon name={showPCA ? "chevronDown" : "search"} size={14} />
                {showPCA ? "Скрыть сравнение" : "Сравнить с калибровкой"}
              </button>
              <button
                type="button"
                data-testid="toggle-table-btn"
                className="button button-small button-ghost"
                onClick={() => setShowTable(!showTable)}
              >
                <Icon name={showTable ? "chevronDown" : "sliders"} size={14} />
                {showTable ? "Скрыть таблицу" : "Сводная таблица"}
              </button>
            </div>
          </div>

          {isChecked && (
            <p className="metric-note" data-testid="assay-check-note">
              «Проверка на ChemCam» — сверка с паспортным составом 71 стандарта, которых модель не видела. Она относится только к спектрам того же прибора ChemCam.{" "}
              <Link to="/methods#assay-check">Результаты и график</Link>
            </p>
          )}

          {certified && (
            <p className="metric-note">
              «Паспорт» — известный состав стандарта {certified.name}. На шкале оценки он отмечен светлой риской.
            </p>
          )}

          {/* Applicability Domain Space Chart */}
          {showPCA && (
            <ApplicabilityDomainChart
              spectrumId={spectrumId}
              wavelengthNm={wavelengthNm}
              intensity={intensity}
              medium={medium}
            />
          )}

          {/* Oxide Grid */}
          <div className="oxide-grid">
            {report.predictions.map((p) => {
              const truth = certified?.composition[p.species];
              if (p.value_wt_percent == null || p.lower_wt_percent == null || p.upper_wt_percent == null) {
                return <div key={p.species} className="metric-box" data-testid={`oxide-card-${p.species}`}>
                  <strong>{formatSpeciesDisplay(p.species)}</strong>
                  <span className="metric-value is-empty" aria-hidden="true">—</span>
                  <p className="metric-note">{p.warning ?? "Оценка недоступна"}</p>
                  {truth != null && <div className="metric-note">Паспорт: <strong className="text-ink">{truth.toFixed(2)} мас.%</strong></div>}
                </div>;
              }
              const ppmValue = Math.round(p.value_wt_percent * 10_000);
              const maxDisplay = Math.max(p.upper_wt_percent * 1.25, (truth ?? 0) * 1.05, 20.0);
              const barLeftPercent = Math.min(100, Math.max(0, (p.lower_wt_percent / maxDisplay) * 100));
              const barWidthPercent = Math.min(100 - barLeftPercent, Math.max(3, ((p.upper_wt_percent - p.lower_wt_percent) / maxDisplay) * 100));
              const pointPercent = Math.min(100, Math.max(0, (p.value_wt_percent / maxDisplay) * 100));
              const stateClass =
                p.status === "out_of_domain" ? "is-danger" : p.status === "near_boundary" ? "is-warning" : "";

              return (
                <div
                  key={p.species}
                  data-testid={`oxide-card-${p.species}`}
                  className="metric-box"
                >
                  {/* Card Title & Badges */}
                  <div className="cluster-between">
                    <div>
                      <div className="cluster">
                        <strong>
                          {formatSpeciesDisplay(p.species)}
                        </strong>
                        <span className="text-muted text-small">
                          ({p.element})
                        </span>
                      </div>
                      <span className="metric-note">
                        {formatSpeciesName(p.species)}
                      </span>
                    </div>
                    {getStatusBadge(p.status)}
                  </div>

                  {/* Value and Interval */}
                  <div>
                    <div className="oxide-value">
                      <span className="metric-value">
                        {p.status === "below_lod" ? (
                          <span className="text-muted">
                            &lt; {(p.lod_wt_percent?.toFixed(2) ?? "—")} мас.%
                          </span>
                        ) : (
                          `${(p.value_wt_percent?.toFixed(2) ?? "—")} мас.%`
                        )}
                      </span>
                      {p.status !== "below_lod" && (
                        <span className="text-muted text-small">
                          ({ppmValue.toLocaleString("ru-RU")} ppm)
                        </span>
                      )}
                    </div>

                    <div className="metric-note">
                      Интервал ({Math.round(confidenceLevel * 100)}%):{" "}
                      <strong className="text-ink">
                        [{(p.lower_wt_percent?.toFixed(2) ?? "—")} — {(p.upper_wt_percent?.toFixed(2) ?? "—")}] мас.%
                      </strong>
                    </div>
                  </div>

                  {/* Visual Conformal Range Bar */}
                  <div className="range-track">
                    {/* Interval range bar */}
                    <div
                      className={`range-interval ${stateClass}`}
                      style={{ left: `${barLeftPercent}%`, width: `${barWidthPercent}%` }}
                    />
                    {/* Point marker */}
                    <div
                      className={`range-point ${stateClass}`}
                      style={{ left: `calc(${pointPercent}% - 2px)` }}
                    />
                    {truth != null && (
                      <div className="range-truth" style={{ left: `calc(${(truth / maxDisplay) * 100}% - 1px)` }} />
                    )}
                  </div>

                  {truth != null && (
                    <div className="metric-note">
                      Паспорт: <strong className="text-ink">{truth.toFixed(2)} мас.%</strong>,{" "}
                      {truth >= p.lower_wt_percent && truth <= p.upper_wt_percent ? "внутри интервала" : "вне интервала"}
                    </div>
                  )}

                  <OxideCheck modelVersion={report.model_version} species={p.species} />

                  {/* Leverage & Warning footer */}
                  <div className="cluster-between metric-note">
                    <span>Предел обнаружения: {(p.lod_wt_percent?.toFixed(2) ?? "—")} мас.%</span>
                    <span>Отклонение от калибровки h: {(p.leverage?.toFixed(2) ?? "—")}</span>
                  </div>

                  {p.warning && (
                    <div className={`text-xs ${p.status === "out_of_domain" ? "status-danger" : "status-warning"}`}>
                      {p.warning}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Full Collapsible Table */}
          {showTable && (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Оксид</th>
                    <th>Элемент</th>
                    <th className="num">Оценка (мас.%)</th>
                    <th className="num">Интервал ({Math.round(confidenceLevel * 100)}%)</th>
                    <th className="num">Предел обнаружения (мас.%)</th>
                    <th className="num">Отклонение h</th>
                    <th>Область применимости</th>
                  </tr>
                </thead>
                <tbody>
                  {report.predictions.map((p) => (
                    <tr key={p.species}>
                      <td>
                        <strong>{formatSpeciesDisplay(p.species)}</strong>{" "}
                        <span className="text-subtle text-xs">
                          {formatSpeciesName(p.species)}
                        </span>
                      </td>
                      <td>{p.element}</td>
                      <td className="num">
                        {p.status === "below_lod"
                          ? `< ${(p.lod_wt_percent?.toFixed(2) ?? "—")}`
                          : (p.value_wt_percent?.toFixed(2) ?? "—")}
                      </td>
                      <td className="num">
                        [{(p.lower_wt_percent?.toFixed(2) ?? "—")} — {(p.upper_wt_percent?.toFixed(2) ?? "—")}]
                      </td>
                      <td className="num">{(p.lod_wt_percent?.toFixed(2) ?? "—")}</td>
                      <td className="num">{(p.leverage?.toFixed(2) ?? "—")}</td>
                      <td>{getStatusBadge(p.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
