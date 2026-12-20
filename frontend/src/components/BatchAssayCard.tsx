import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type BatchAssayResponse } from "../api/client";
import { Loading } from "./Feedback";
import { Icon } from "./Icon";
import { OxideCheck } from "./OxideCheck";
import { assayCheck, domainStatus } from "../lib/assayValidation";
import "./dossier.css";

export function BatchAssayCard({ batchId }: { batchId: string }) {
  const [confidenceLevel, setConfidenceLevel] = useState<number>(0.95);

  const assayQuery = useQuery<BatchAssayResponse>({
    queryKey: ["batchAssayMatrix", batchId, confidenceLevel],
    queryFn: ({ signal }) =>
      api.batchAssayMatrix(batchId, confidenceLevel, { signal }),
    enabled: Boolean(batchId),
    staleTime: 60_000,
  });

  const matrix = assayQuery.data;

  const oxideColumns = ["FeOT", "MgO", "CaO", "TiO2", "SiO2", "Al2O3"];

  return (
    <div className="card card-stacked batch-assay" data-testid="batch-assay-card">
      {/* Header */}
      <div className="card-header">
        <div className="module-title">
          <Icon name="flask" size={20} />
          <div>
            <h2>Состав образцов: оксиды</h2>
            <p className="module-subtitle">
              Модель обучена на измерениях стенда ChemCam LANL, для других приборов не проверена. Средние посчитаны по доступным оценкам.
            </p>
          </div>
        </div>

        <div className="module-tools">
          <label>
            Уровень доверия:
            <select
              aria-label="Уровень доверия конформного интервала"
              value={confidenceLevel}
              onChange={(e) => setConfidenceLevel(Number(e.target.value))}
            >
              <option value={0.9}>90%</option>
              <option value={0.95}>95%</option>
              <option value={0.99}>99%</option>
            </select>
          </label>

          <a
            href={api.batchAssayMatrixDownloadUrl(batchId, confidenceLevel)}
            download={`batch_${batchId}_assay_matrix.csv`}
            className="button button-small"
          >
            <Icon name="download" size={16} />
            Скачать таблицу (CSV)
          </a>
        </div>
      </div>

      {assayQuery.isPending && (
        <Loading>Считаем содержание оксидов и интервалы…</Loading>
      )}

      {assayQuery.error && (
        <div className="notice notice-error">
          {assayQuery.error instanceof Error
            ? assayQuery.error.message
            : "Не удалось загрузить состав образцов"}
        </div>
      )}

      {matrix && (
        <div className="stack">
          {matrix.summary.out_of_domain_count > 0 && matrix.summary.out_of_domain_count === matrix.summary.total_samples && (
            <div className="notice notice-warning">
              Все файлы вне калибровки хотя бы по одному оксиду. Отдельные оценки ниже — не измеренный
              состав: проверка на ChemCam относится только к спектрам этого прибора.
            </div>
          )}

          {/* Summary KPIs */}
          <div className="metric-grid">
            <div className="metric-box">
              <div className="metric-label">Образцы в пакете</div>
              <div className="metric-value">{matrix.summary.total_samples}</div>
              <div className="metric-note">
                В калибровке: <strong className="status-success">{matrix.summary.in_domain_count}</strong>
                {matrix.summary.partial_count > 0 && <span> · Не все оксиды: {matrix.summary.partial_count}</span>}
                {matrix.summary.unavailable_count > 0 && <span> · Нет оценки: {matrix.summary.unavailable_count}</span>}
                {matrix.summary.out_of_domain_count > 0 && (
                  <>
                    {" "}
                    · Вне калибровки: <strong className="status-danger">{matrix.summary.out_of_domain_count}</strong>
                  </>
                )}
              </div>
            </div>

            <div className="metric-box">
              <div className="metric-label">Средняя сумма оксидов</div>
              <div className="metric-value">
                {(matrix.summary.mean_total_mass_wt_percent?.toFixed(2) ?? "—")} мас.%
              </div>
              <div className="metric-note">
                Уровень доверия: {(matrix.summary.confidence_level * 100).toFixed(0)}%
              </div>
            </div>

            {Object.entries(matrix.summary.mean_concentrations).map(([oxide, meanVal]) => (
              <div key={oxide} className="metric-box">
                <div className="metric-label">{oxide} (среднее)</div>
                <div className="metric-value metric-value-sm">{meanVal.toFixed(2)} мас.%</div>
                <OxideCheck modelVersion={matrix.model_version} species={oxide} />
              </div>
            ))}
          </div>

          {/* Matrix Samples Table */}
          <div className="table-scroll batch-assay-table">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Файл / Образец</th>
                  <th className="center">Область применимости</th>
                  <th className="num">Отклонение h (наибольшее)</th>
                  {oxideColumns.map((ox) => (
                    <th key={ox} className="num">
                      {ox} (мас.%)
                      {ox in matrix.summary.mean_concentrations && assayCheck(matrix.model_version, ox)?.confirmed === false && (
                        <div className="status-warning">проверка не пройдена</div>
                      )}
                    </th>
                  ))}
                  <th className="num">Сумма (мас.%)</th>
                </tr>
              </thead>
              <tbody>
                {matrix.samples.map((s) => {
                  const getOx = (ox: string) => {
                    const p = s.predictions[ox];
                    return p ? `${(p.value_wt_percent?.toFixed(2) ?? "—")}` : "—";
                  };

                  return (
                    <tr key={s.file_id}>
                      <td>
                        <div className="batch-assay-strong">{s.relative_path}</div>
                        {s.sample_id && (
                          <div className="text-xs text-muted">ID: {s.sample_id}</div>
                        )}
                      </td>
                      <td className="center">
                        <span className={`badge ${domainStatus(s.applicability_status).badge}`}>
                          {domainStatus(s.applicability_status).label}
                        </span>
                      </td>
                      <td className="num">{(s.max_leverage?.toFixed(2) ?? "—")}</td>
                      {oxideColumns.map((ox) => (
                        <td key={ox} className="num">{getOx(ox)}</td>
                      ))}
                      <td className="num batch-assay-strong">
                        {(s.total_mass_wt_percent?.toFixed(2) ?? "—")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
