import { useEffect, useRef, useState } from "react";
import {
  api,
  type MeasurementDossierResponse,
} from "../api/client";
import { Loading } from "./Feedback";
import { Icon } from "./Icon";
import { OxideCheck } from "./OxideCheck";
import "./dossier.css";

export function DossierModal({
  isOpen,
  onClose,
  spectrumId,
  seriesId,
  wavelengthNm,
  intensity,
  transferProfileId = "identity",
  plasmaElement = "auto",
  plasmaFwhmNm = 0.10,
  confidenceLevel = 0.95,
  medium = "vacuum",
}: {
  isOpen: boolean;
  onClose: () => void;
  spectrumId?: string;
  seriesId?: string;
  wavelengthNm?: number[];
  intensity?: number[];
  transferProfileId?: string;
  plasmaElement?: string;
  plasmaFwhmNm?: number;
  confidenceLevel?: number;
  medium?: "air" | "vacuum";
}) {
  const [dossier, setDossier] = useState<MeasurementDossierResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"lines" | "assay" | "protocol">("lines");
  const [lineFilter, setLineFilter] = useState<string>("");
  const closeButton = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      returnFocus?.focus();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    let active = true;
    setDossier(null);
    setLoading(true);
    setError(null);

    api
      .dossierGenerate({
        spectrum_id: spectrumId,
        series_id: seriesId,
        wavelength_nm: spectrumId || seriesId ? undefined : wavelengthNm,
        intensity: spectrumId || seriesId ? undefined : intensity,
        transfer_profile_id: transferProfileId,
        plasma_element: plasmaElement,
        plasma_fwhm_nm: plasmaFwhmNm,
        confidence_level: confidenceLevel,
        medium,
      })
      .then((data) => {
        if (active) {
          setDossier(data);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Не удалось сформировать досье");
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [
    isOpen,
    spectrumId,
    seriesId,
    wavelengthNm,
    intensity,
    transferProfileId,
    plasmaElement,
    plasmaFwhmNm,
    confidenceLevel,
    medium,
  ]);

  if (!isOpen) return null;

  const filteredLines = (dossier?.explainability.lines ?? []).filter((l) => {
    if (!lineFilter.trim()) return true;
    const q = lineFilter.toLowerCase();
    return (
      l.element.toLowerCase().includes(q) ||
      l.line_name.toLowerCase().includes(q) ||
      l.target_oxide.toLowerCase().includes(q)
    );
  });

  const tabs = [
    { id: "lines", label: `Линии NIST (${dossier?.explainability.lines.length ?? 0})` },
    { id: "assay", label: "Оксидный состав (Assay)" },
    { id: "protocol", label: "Протокол (Markdown)" },
  ] as const;

  const domainBadge = (status: string) =>
    status === "in_domain" ? "badge-success" : status === "near_boundary" ? "badge-warning" : "badge-danger";

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dossier-modal-title"
      data-testid="dossier-modal"
    >
      <div className="modal">
        {/* Modal Header */}
        <div className="modal-header">
          <div className="module-title">
            <Icon name="file" size={20} />
            <h2 id="dossier-modal-title">Измерительное досье спектра</h2>
            {dossier && <span className="badge dossier-id">{dossier.dossier_id}</span>}
          </div>
          <button ref={closeButton} type="button" className="button-ghost button-small" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" size={20} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="modal-body">
          {loading && <Loading>Формирование досье и сопоставление линий со справочником NIST...</Loading>}

          {error && <div className="notice notice-error">{error}</div>}

          {dossier && !loading && (
            <div className="stack">
              {/* Executive Summary & Badges */}
              <div className="inset dossier-summary">
                <div className="dossier-summary-text">{dossier.executive_summary}</div>

                <div className="cluster dossier-facts">
                  <div className="dossier-fact">
                    <span className="text-muted">Чистота спектра: </span>
                    <strong className="icon-accent">
                      {(dossier.explainability.spectral_purity_score * 100).toFixed(1)}%
                    </strong>
                  </div>

                  <div className="dossier-fact">
                    <span className="text-muted">Температура плазмы: </span>
                    <strong>
                      {dossier.plasma?.temperature_k ? `${dossier.plasma.temperature_k.toFixed(0)} K` : dossier.plasma?.temperature_message || "Нет оценки"}
                    </strong>
                  </div>

                  {dossier.plasma?.stark && (
                    <div className="dossier-fact">
                      <span className="muted">Плотность электронов по Hα: </span>
                      <strong>{dossier.plasma.stark.electron_density_cm3 == null
                        ? dossier.plasma.stark.status_message
                        : `${dossier.plasma.stark.electron_density_cm3.toExponential(2)} см⁻³`}</strong>
                    </div>
                  )}

                  <div className="dossier-fact">
                    <span className="text-muted">LTE Критерий: </span>
                    <strong className={dossier.plasma?.lte_valid ? "status-success" : "status-warning"}>
                      {dossier.plasma?.lte_valid == null ? "Недостаточно данных" : dossier.plasma.lte_valid ? "Соблюден" : "Не соблюден"}
                    </strong>
                  </div>

                  <div className="dossier-fact">
                    <span className="text-muted">Масса оксидов: </span>
                    <strong>
                      {dossier.quantitative?.total_detected_mass_wt_percent?.toFixed(2) ?? "—"} wt%
                    </strong>
                  </div>

                  <div className="dossier-fact dossier-mono">
                    <span className="text-muted">SHA-256: </span>
                    <span>{dossier.sha256.slice(0, 16)}...</span>
                  </div>
                </div>
              </div>

              {/* Action Toolbar */}
              <div className="cluster-between">
                {/* Navigation Tabs */}
                <div className="segmented-control">
                  {tabs.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      aria-pressed={activeTab === tab.id}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Export / Download Buttons */}
                <div className="cluster">
                  <a
                    href={api.dossierDownloadUrl(dossier.dossier_id, "html")}
                    target="_blank"
                    rel="noreferrer"
                    className="button button-small"
                  >
                    <Icon name="file" size={16} />
                    Печать / HTML
                  </a>
                  <a
                    href={api.dossierDownloadUrl(dossier.dossier_id, "csv")}
                    download={`${dossier.dossier_id}_lines.csv`}
                    className="button button-small"
                  >
                    <Icon name="download" size={16} />
                    Линии CSV
                  </a>
                  <a
                    href={api.dossierDownloadUrl(dossier.dossier_id, "json")}
                    download={`${dossier.dossier_id}.json`}
                    className="button button-small"
                  >
                    <Icon name="download" size={16} />
                    JSON
                  </a>
                </div>
              </div>

              {/* Tab: Lines NIST */}
              {activeTab === "lines" && (
                <div className="stack-sm">
                  <div className="cluster">
                    <input
                      type="text"
                      className="dossier-filter"
                      placeholder="Фильтр по элементу, оксиду или длине волны..."
                      value={lineFilter}
                      onChange={(e) => setLineFilter(e.target.value)}
                    />
                    <span className="text-muted text-small">Показано: {filteredLines.length}</span>
                  </div>

                  <div className="table-scroll dossier-table">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Линия</th>
                          <th className="num">λ vac (нм)</th>
                          <th className="num">λ meas (нм)</th>
                          <th className="num">Пик</th>
                          <th className="num">Фон</th>
                          <th className="num">Net</th>
                          <th className="num">SBR</th>
                          <th className="center">Статус</th>
                          <th>Наложение</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredLines.map((line) => (
                          <tr key={line.line_name} className={line.detected ? "row-detected" : undefined}>
                            <td className="dossier-strong">{line.line_name}</td>
                            <td className="num">{line.wavelength_vacuum_nm.toFixed(3)}</td>
                            <td className="num">{line.measured_wavelength_nm.toFixed(3)}</td>
                            <td className="num">{line.peak_intensity.toFixed(1)}</td>
                            <td className="num text-muted">{line.background_intensity.toFixed(1)}</td>
                            <td className="num dossier-strong">{line.net_intensity.toFixed(1)}</td>
                            <td className={line.signal_to_background_ratio >= 2.0 ? "num status-success" : "num"}>
                              {line.signal_to_background_ratio.toFixed(2)}
                            </td>
                            <td className="center">
                              <span className={line.detected ? "badge badge-success" : "badge"}>
                                {line.detected ? "Найдена" : "—"}
                              </span>
                            </td>
                            <td className="text-small">
                              {line.is_blend ? (
                                <span className="status-danger">
                                  Бленд ({line.interfering_elements.join(", ")})
                                </span>
                              ) : (
                                <span className="text-muted">Чистая</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Tab: Assay */}
              {activeTab === "assay" && (
                <div className="table-scroll dossier-table">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Оксид</th>
                        <th className="num">Массовая доля (wt%)</th>
                        <th className="center">Доверительный интервал</th>
                        <th className="center">Область применимости</th>
                        <th className="num">Leverage h(x)</th>
                        <th>Проверка на ChemCam</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(dossier.quantitative?.predictions ?? []).map((pred) => (
                        <tr key={pred.species}>
                          <td className="dossier-strong">{pred.species}</td>
                          <td className="num dossier-strong">{(pred.value_wt_percent?.toFixed(3) ?? "—")}</td>
                          <td className="center text-muted">
                            [{(pred.lower_wt_percent?.toFixed(3) ?? "—")} – {(pred.upper_wt_percent?.toFixed(3) ?? "—")}]
                          </td>
                          <td className="center">
                            <span className={`badge ${domainBadge(pred.status)}`}>{pred.status}</span>
                          </td>
                          <td className="num">{(pred.leverage?.toFixed(2) ?? "—")}</td>
                          <td>{pred.value_wt_percent == null ? "—" : <OxideCheck modelVersion={dossier.quantitative?.model_version ?? ""} species={pred.species} />}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Tab: Protocol Markdown */}
              {activeTab === "protocol" && (
                <div className="inset dossier-protocol">
                  <pre>{dossier.markdown_report}</pre>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
