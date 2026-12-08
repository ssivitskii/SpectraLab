import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Data, Layout } from "plotly.js";
import {
  api,
  type TransferApplyResponse,
  type TransferProfilesListResponse,
} from "../api/client";
import { Chart } from "./Chart";
import { chartColors, photonChartLayout } from "./chartTheme";
import { Loading } from "./Feedback";
import { Icon } from "./Icon";
import "./research-cards.css";

function formatMethodName(method: string): string {
  switch (method) {
    case "pds":
      return "PDS стандартизация";
    case "wavelength_alignment":
      return "Совмещение длин волн";
    case "combined":
      return "PDS + Совмещение шкалы";
    case "identity":
      return "Прямой спектр (Raw)";
    default:
      return method;
  }
}

export function CalibrationTransferCard({
  spectrumId,
  wavelengthNm,
  intensity,
  medium = "vacuum",
  onProfileChange,
  onTransferApplied,
}: {
  spectrumId?: string;
  wavelengthNm?: number[];
  intensity?: number[];
  medium?: string;
  onProfileChange?: (profile: string) => void;
  onTransferApplied?: (
    correctedWave: number[],
    correctedFlux: number[],
    profileId: string,
  ) => void;
}) {
  const [selectedProfile, setSelectedProfile] = useState<string>("identity");
  const [showDiff, setShowDiff] = useState<boolean>(false);

  // 1. Fetch available profiles
  const profilesQuery = useQuery<TransferProfilesListResponse>({
    queryKey: ["transferProfiles"],
    queryFn: ({ signal }) => api.transferProfiles({ signal }),
    staleTime: 120_000,
  });

  const isEnabled = Boolean(
    spectrumId || (wavelengthNm && intensity && wavelengthNm.length >= 10),
  );

  // 2. Apply transfer transformation
  const applyQuery = useQuery<TransferApplyResponse>({
    queryKey: [
      "transferApply",
      spectrumId,
      selectedProfile,
      medium,
      spectrumId ? null : wavelengthNm,
      spectrumId ? null : intensity,
    ],
    queryFn: ({ signal }) =>
      api.transferApply(
        {
          spectrum_id: spectrumId ?? null,
          wavelength_nm: spectrumId ? null : (wavelengthNm ?? null),
          intensity: spectrumId ? null : (intensity ?? null),
          profile_id: selectedProfile,
          medium: (medium === "air" ? "air" : "vacuum") as "air" | "vacuum",
        },
        { signal },
      ),
    enabled: isEnabled,
    staleTime: 60_000,
  });

  const transferResult = applyQuery.data;

  // Propagate applied transfer to parent if listener provided
  useEffect(() => {
    if (transferResult && onTransferApplied) {
      onTransferApplied(
        transferResult.wavelength_nm,
        transferResult.intensity,
        transferResult.profile_id,
      );
    }
  }, [transferResult, onTransferApplied]);

  // Chart data
  const chartTraces = useMemo<Data[]>(() => {
    if (!transferResult || transferResult.is_identity || !wavelengthNm || !intensity) {
      return [];
    }

    const traces: Data[] = [
      {
        x: wavelengthNm,
        y: intensity,
        type: "scatter",
        mode: "lines",
        name: `Исходный спектр (${medium === "air" ? "воздух" : "вакуум"})`,
        line: { color: chartColors.muted, width: 1.5, dash: "dot" },
        opacity: 0.7,
      },
      {
        x: transferResult.wavelength_nm,
        y: transferResult.intensity,
        type: "scatter",
        mode: "lines",
        name: `Скорректированный (${transferResult.profile_id})`,
        line: { color: chartColors.observed, width: 2 },
      },
    ];

    const original = transferResult.original_on_corrected_grid;
    if (showDiff && original) {
      const diff = transferResult.intensity.map((v, i) => v - original[i]);
      traces.push({
        x: transferResult.wavelength_nm,
        y: diff,
        type: "scatter",
        mode: "lines",
        name: "Разность (Δ = Corr - Raw)",
        line: { color: chartColors.active, width: 1.5 },
      });
    }

    return traces;
  }, [transferResult, wavelengthNm, intensity, showDiff, medium]);

  const chartLayout = useMemo<Partial<Layout>>(() => {
    return photonChartLayout({
      title: { text: "Сравнение спектра: до и после калибровочного переноса", font: { size: 13 } },
      xaxis: { title: { text: "Длина волны, нм" } },
      yaxis: { title: { text: "Интенсивность, отн. ед." } },
      height: 280,
      margin: { l: 55, r: 25, t: 35, b: 40 },
      showlegend: true,
      legend: { orientation: "h", y: -0.25 },
    });
  }, []);

  const profiles = profilesQuery.data?.profiles ?? [];
  const currentProfile = profiles.find((p) => p.profile_id === selectedProfile);

  return (
    <section className="card card-stacked" data-testid="calibration-transfer-card">
      {/* Header */}
      <div className="module-header">
        <div className="module-title">
          <Icon name="sliders" size={20} className="icon-accent" />
          <div>
            <h3>
              Калибровочный перенос спектра (Calibration Transfer / PDS)
            </h3>
            <span className="module-subtitle">
              Адаптация к аппаратным сдвигам, размытию линий и межприборной чувствительности
            </span>
          </div>
        </div>

        {/* Profile Selector */}
        <div className="module-tools">
          <label htmlFor="transfer-profile-select">
            Профиль переноса:
          </label>
          <select
            id="transfer-profile-select"
            data-testid="transfer-profile-select"
            className="select-compact"
            value={selectedProfile}
            onChange={(e) => { setSelectedProfile(e.target.value); onProfileChange?.(e.target.value); }}
          >
            {profiles.map((p) => (
              <option key={p.profile_id} value={p.profile_id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {currentProfile?.qualification === "synthetic_demo" && (
        <div className="notice notice-warning" data-testid="transfer-demo-notice">
          <Icon name="info" size={16} />
          <span>
            Демонстрационный профиль: матрица переноса задана вручную и не обучалась на парах
            спектров реальных приборов. Показывает работу метода, а не коррекцию конкретного
            спектрометра.
          </span>
        </div>
      )}

      {/* Loading state */}
      {applyQuery.isLoading && (
        <div className="center-state">
          <Loading>Применение калибровочной трансформации...</Loading>
        </div>
      )}

      {/* Error state */}
      {applyQuery.isError && (
        <div
          data-testid="transfer-error"
          className="notice notice-error"
        >
          <Icon name="info" size={16} />
          <span>
            Ошибка переноса:{" "}
            {applyQuery.error instanceof Error
              ? applyQuery.error.message
              : "Не удалось применить трансформацию"}
          </span>
        </div>
      )}

      {/* Success Content */}
      {applyQuery.isSuccess && transferResult && (
        <div className="stack">
          {/* Diagnostic Metrics Row */}
          <div className="metric-grid">
            {/* Shift Card */}
            <div className="metric-box">
              <span className="metric-label">Сдвиг оси длины волны (Δλ)</span>
              <div className="metric-value">
                {transferResult.diagnostics.shift_detected_nm !== 0
                  ? `${transferResult.diagnostics.shift_detected_nm > 0 ? "+" : ""}${transferResult.diagnostics.shift_detected_nm.toFixed(3)} нм`
                  : "0.000 нм"}
              </div>
              <span className="metric-note">
                {transferResult.diagnostics.shift_detected_nm !== 0
                  ? "Скомпенсирован полиномом"
                  : "Сдвиг не обнаружен / Identity"}
              </span>
            </div>

            {/* RMSD Change Card */}
            <div className="metric-box">
              <span className="metric-label">RMSD изменения формы</span>
              <div className="metric-value">
                {transferResult.diagnostics.rmsd_change.toFixed(2)}
              </div>
              <span className="metric-note">
                СКО коррекции профиля
              </span>
            </div>

            {/* Correction Factor Card */}
            <div className="metric-box">
              <span className="metric-label">Множитель отклика PDS</span>
              <div className="metric-value">
                {transferResult.diagnostics.mean_correction_factor.toFixed(3)}×
              </div>
              <span className="metric-note">
                Медианный масштаб чувствительности
              </span>
            </div>

            {/* Profile Status Card */}
            <div className="metric-box">
              <span className="metric-label">Метод трансформации</span>
              <div className="cluster">
                <span
                  className={`badge ${
                    transferResult.is_identity ? "badge-neutral" : "badge-success"
                  }`}
                >
                  {formatMethodName(transferResult.method)}
                </span>
              </div>
              <span className="metric-note">
                {currentProfile?.target_instrument
                  ? `${currentProfile.source_instrument} → ${currentProfile.target_instrument}`
                  : "Без приборного переноса"}
              </span>
            </div>
          </div>

          {/* Interactive Comparison Plot */}
          {chartTraces.length > 0 && (
            <div className="inset">
              <div className="inset-heading">
                <span>
                  Визуальный контроль переноса
                </span>
                <button
                  type="button"
                  data-testid="toggle-diff-btn"
                  className="button button-small button-ghost"
                  onClick={() => setShowDiff(!showDiff)}
                >
                  <Icon name="activity" size={14} />
                  {showDiff ? "Скрыть разность (Δ)" : "Показать разность (Δ)"}
                </button>
              </div>

              <div className="chart-box-md">
                <Chart
                  data={chartTraces}
                  layout={chartLayout}
                  label="График калибровочного переноса"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

