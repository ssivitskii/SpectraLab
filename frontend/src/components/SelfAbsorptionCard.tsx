import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  api,
  type DoubletAbsorptionDto,
  type SelfAbsorptionResponse,
  type CFLibsResponse,
  type PlasmaElement,
} from "../api/client";
import { Loading } from "./Feedback";

function getDoubletStatusBadge(status: DoubletAbsorptionDto["status"]) {
  switch (status) {
    case "absorbed":
      return <span className="badge badge-warning">Самопоглощение (τ₀ ≥ 0.2)</span>;
    case "thin":
      return <span className="badge badge-success">Поглощение слабое</span>;
    case "not_detected":
      return <span className="badge">Не обнаружен</span>;
    case "not_covered":
      return <span className="badge">Неполное покрытие</span>;
    case "ratio_out_of_model":
      return <span className="badge badge-warning">Отношение вне модели</span>;
    default:
      return <span className="badge">{status}</span>;
  }
}

export function SelfAbsorptionCard({
  spectrumId,
  wavelengthNm,
  intensity,
  medium = "vacuum",
  element = "auto",
  fwhm = 0.10,
}: {
  spectrumId?: string;
  wavelengthNm?: number[];
  intensity?: number[];
  medium?: string;
  element?: PlasmaElement;
  fwhm?: number;
}) {
  const [showDetails, setShowDetails] = useState<boolean>(false);

  const isEnabled = Boolean(
    spectrumId || (wavelengthNm && intensity && wavelengthNm.length >= 10),
  );

  const saQuery = useQuery<SelfAbsorptionResponse>({
    queryKey: [
      "plasmaSelfAbsorption",
      spectrumId,
      medium,
      spectrumId ? null : wavelengthNm,
      spectrumId ? null : intensity,
    ],
    queryFn: ({ signal }) =>
      api.plasmaSelfAbsorption(
        {
          spectrum_id: spectrumId ?? null,
          wavelength_nm: spectrumId ? null : (wavelengthNm ?? null),
          intensity: spectrumId ? null : (intensity ?? null),
          medium: (medium === "air" ? "air" : "vacuum") as "air" | "vacuum",
        },
        { signal },
      ),
    enabled: isEnabled,
    staleTime: 60_000,
  });

  const cfLibsQuery = useQuery<CFLibsResponse>({
    queryKey: [
      "plasmaCFLibs",
      spectrumId,
      element,
      fwhm,
      medium,
      spectrumId ? null : wavelengthNm,
      spectrumId ? null : intensity,
    ],
    queryFn: ({ signal }) =>
      api.plasmaCFLibs(
        {
          spectrum_id: spectrumId ?? null,
          wavelength_nm: spectrumId ? null : (wavelengthNm ?? null),
          intensity: spectrumId ? null : (intensity ?? null),
          element,
          instrumental_fwhm_nm: fwhm,
          medium: (medium === "air" ? "air" : "vacuum") as "air" | "vacuum",
        },
        { signal },
      ),
    enabled: isEnabled,
    staleTime: 60_000,
  });

  const saData = saQuery.data;
  const cfData = cfLibsQuery.data;

  return (
    <section className="absorption-panel" data-testid="self-absorption-card">
      <header className="diagnostics-header">
        <h3>Самопоглощение и состав без калибровки</h3>
        {saData?.mean_self_absorption_factor != null && (
          <span className="tag">Среднее пропускание · {(100 * saData.mean_self_absorption_factor).toFixed(1)}%</span>
        )}
      </header>
      {saQuery.isLoading && <Loading>Расчёт самопоглощения…</Loading>}
      {saQuery.isError && <p className="notice error" role="alert">Ошибка расчёта самопоглощения плазмы.</p>}
      {saData && (
        <>
          <p className="muted">{saData.summary}</p>
          <div className="doublet-grid">
            {saData.doublets.map(d => (
              <article className="doublet" key={d.name}>
                <h4>{d.name} нм</h4>
                {getDoubletStatusBadge(d.status)}
                {d.observed_ratio != null && <dl className="doublet-values">
                  <div><dt>Измеренное отношение</dt><dd>{d.observed_ratio.toFixed(2)}</dd></div>
                  <div><dt>Без поглощения было бы</dt><dd>{d.theoretical_ratio.toFixed(2)}</dd></div>
                  {d.tau_line1 != null && <div><dt>Оптическая толщина τ₀</dt><dd>{d.tau_line1.toFixed(3)}</dd></div>}
                  {d.sa_factor_line1 != null && <div><dt>Пропускание</dt><dd>{(d.sa_factor_line1 * 100).toFixed(1)}%</dd></div>}
                  {d.line1_i_corrected != null && d.line1_i_obs != null && (
                    <div><dt>Поправка I → I₀</dt><dd>{d.line1_i_obs.toFixed(2)} → {d.line1_i_corrected.toFixed(2)}</dd></div>
                  )}
                </dl>}
                {d.status === "ratio_out_of_model" && (
                  <p className="muted">Для конечной толщины требуется 1 &lt; R ≤ R<sub>тонк</sub>. Поправка недоступна.</p>
                )}
                {d.status === "not_covered" && <p className="muted">Недостаточно отсчётов у центра линий или с обеих сторон для оценки фона.</p>}
                {d.status === "not_detected" && <p className="muted">Для расчёта обе линии должны превышать локальный фон на 25% или больше.</p>}
              </article>
            ))}
          </div>
        </>
      )}
      <div className="cf-results">
        <h4>Доли элементов без калибровки (CF-LIBS)</h4>
        {cfLibsQuery.isLoading && <Loading>Расчёт долей нейтральных атомов…</Loading>}
        {cfLibsQuery.isError && <p className="notice error" role="alert">Ошибка расчёта CF-LIBS.</p>}
        {cfData && <>
          {cfData.temperature_k != null && <p className="muted">
            Температура {cfData.temperature_element && `по ${cfData.temperature_element} `}· {cfData.temperature_k.toFixed(0)} K
          </p>}
          {cfData.elements.length === 0 ? <p>{cfData.summary}</p> : <>
            <p className="muted">Доли нормированы по обнаруженным нейтральным атомам.</p>
            <div className="doublet-grid">{cfData.elements.map(el => (
              <article className="doublet" key={el.element}>
                <h4>{el.element}</h4>
                <dl className="doublet-values">
                  <div><dt>Массовая доля</dt><dd>{el.weight_fraction_wt.toFixed(1)}%</dd></div>
                  <div><dt>Атомная доля</dt><dd>{(el.atomic_fraction * 100).toFixed(1)}%</dd></div>
                  <div><dt>Линий</dt><dd>{el.lines_used_count}</dd></div>
                </dl>
              </article>
            ))}</div>
            <button type="button" aria-expanded={showDetails} onClick={() => setShowDetails(!showDetails)}>
              {showDetails ? "Скрыть детали" : "Подробнее"}
            </button>
            {showDetails && <div>
              <p>{cfData.summary}</p>
              <p>Коэффициент нормировки F · {cfData.normalization_factor_f?.toExponential(3) ?? "—"}</p>
              <ul>{cfData.elements.map(el => <li key={el.element}>
                {el.element} I · {el.wavelengths_used_nm.map(w => w.toFixed(3)).join(", ")} нм
              </li>)}</ul>
            </div>}
          </>}
        </>}
      </div>
    </section>
  );
}
