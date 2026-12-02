import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Data, Layout } from "plotly.js";
import { api, type ApplicabilitySpaceResponse } from "../api/client";
import { Chart } from "./Chart";
import { chartColors, photonChartLayout } from "./chartTheme";
import { Icon } from "./Icon";
import { Loading } from "./Feedback";
import "./research-cards.css";

// Photon state tokens (chartColors has no state roles): --success, --warning, --danger.
const stateColors = { success: "#97d9bb", warning: "#edc485", danger: "#f2a5a5" } as const;

function getStatusBadge(status: ApplicabilitySpaceResponse["status"]) {
  switch (status) {
    case "in_domain":
      return <span className="badge badge-success">Внутри области (AD)</span>;
    case "near_boundary":
      return <span className="badge badge-warning">Граница AD (95%)</span>;
    case "out_of_domain":
      return <span className="badge badge-danger">Экстраполяция (OOD)</span>;
    default:
      return <span className="badge">{status}</span>;
  }
}

export function ApplicabilityDomainChart({
  spectrumId,
  wavelengthNm,
  intensity,
  medium = "vacuum",
}: {
  spectrumId?: string;
  wavelengthNm?: number[];
  intensity?: number[];
  medium?: string;
}) {
  const [showContributions, setShowContributions] = useState<boolean>(true);

  const isEnabled = Boolean(
    spectrumId || (wavelengthNm && intensity && wavelengthNm.length >= 10),
  );

  const query = useQuery<ApplicabilitySpaceResponse>({
    queryKey: [
      "applicabilitySpace",
      spectrumId,
      medium,
      spectrumId ? null : wavelengthNm,
      spectrumId ? null : intensity,
    ],
    queryFn: ({ signal }) =>
      api.quantitativeApplicabilitySpace(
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

  const data = query.data;

  const chartTraces = useMemo<Data[]>(() => {
    if (!data) return [];

    const traces: Data[] = [];

    // 1. Group calibration scores by label
    const groups: Record<string, { x: number[]; y: number[] }> = {};
    for (const item of data.calibration_scores) {
      const x = Number(item[0]);
      const y = Number(item[1]);
      const lbl = String(item[2] || "Стандарт");
      if (!groups[lbl]) {
        groups[lbl] = { x: [], y: [] };
      }
      groups[lbl].x.push(x);
      groups[lbl].y.push(y);
    }

    const groupColors: Record<string, string> = {
      Базальт: chartColors.muted,
      Андезит: chartColors.clean,
      Гранит: "#c9b48f", // muted sand: a category hue, not the amber reference-line role
      Перидотит: "#7f95a3", // --subtle family; cyan and state colours stay with the current sample
    };

    for (const [lbl, coords] of Object.entries(groups)) {
      traces.push({
        x: coords.x,
        y: coords.y,
        mode: "markers",
        type: "scatter",
        name: lbl,
        marker: {
          size: 7,
          color: groupColors[lbl] ?? chartColors.clean,
          opacity: 0.65,
        },
        hoverinfo: "text",
        hovertext: coords.x.map(
          (_, i) => `${lbl}<br>PC1: ${coords.x[i].toFixed(2)}<br>PC2: ${coords.y[i].toFixed(2)}`,
        ),
      });
    }

    // 2. Hotelling T^2 95% ellipse
    if (data.ellipse_95 && data.ellipse_95.length > 0) {
      traces.push({
        x: data.ellipse_95.map((pt) => pt[0]),
        y: data.ellipse_95.map((pt) => pt[1]),
        mode: "lines",
        type: "scatter",
        name: "Граница T² (95%)",
        line: {
          color: stateColors.warning,
          width: 1.5,
          dash: "dash",
        },
        hoverinfo: "name",
      });
    }

    // 3. Hotelling T^2 99% ellipse
    if (data.ellipse_99 && data.ellipse_99.length > 0) {
      traces.push({
        x: data.ellipse_99.map((pt) => pt[0]),
        y: data.ellipse_99.map((pt) => pt[1]),
        mode: "lines",
        type: "scatter",
        name: "Граница T² (99%)",
        line: {
          color: stateColors.danger,
          width: 1.5,
          dash: "dot",
        },
        hoverinfo: "name",
      });
    }

    // 4. Current sample point
    const sampleColor =
      data.status === "in_domain"
        ? stateColors.success
        : data.status === "near_boundary"
          ? stateColors.warning
          : stateColors.danger;

    traces.push({
      x: [data.sample_pc1],
      y: [data.sample_pc2],
      mode: "markers",
      type: "scatter",
      name: "Текущий образец",
      marker: {
        size: 13,
        color: sampleColor,
        symbol: "cross",
        line: {
          color: chartColors.surface,
          width: 1.5,
        },
      },
      hoverinfo: "text",
      hovertext: [
        `Текущий образец<br>` +
          `Статус: ${data.status}<br>` +
          `PC1: ${data.sample_pc1.toFixed(2)}<br>` +
          `PC2: ${data.sample_pc2.toFixed(2)}<br>` +
          `T²: ${data.t_squared.toFixed(2)} (порог 95%: ${data.t_squared_limit_95.toFixed(2)})<br>` +
          `Q: ${data.q_residual.toFixed(2)} (порог 95%: ${data.q_residual_limit_95.toFixed(2)})`,
      ],
    });

    return traces;
  }, [data]);

  const chartLayout = useMemo<Partial<Layout>>(() => {
    const pc1Var = data?.variance_explained[0]
      ? (data.variance_explained[0] * 100).toFixed(1)
      : "0";
    const pc2Var = data?.variance_explained[1]
      ? (data.variance_explained[1] * 100).toFixed(1)
      : "0";

    return photonChartLayout({
      title: undefined,
      xaxis: {
        title: { text: `PC1 (${pc1Var}% дисперсии)` },
      },
      yaxis: {
        title: { text: `PC2 (${pc2Var}% дисперсии)` },
      },
      legend: {
        orientation: "h",
        y: -0.22,
        x: 0.5,
        xanchor: "center",
      },
      height: 380,
      margin: { l: 50, r: 20, t: 20, b: 65 },
    });
  }, [data]);

  return (
    <div className="inset stack" data-testid="applicability-domain-card">
      <div className="card-header">
        <div className="module-title">
          <Icon name="search" className="icon-accent" />
          <div>
            <h4>Пространство применимости (PCA & Hotelling T²)</h4>
            <span className="module-subtitle">
              Многомерный хемометрический контроль экстраполяции и ортогональных Q-невязок
            </span>
          </div>
        </div>

        {data && (
          <div className="cluster">
            {getStatusBadge(data.status)}
          </div>
        )}
      </div>

      {query.isLoading && (
        <div className="center-state">
          <Loading>Построение хемометрической проекции...</Loading>
        </div>
      )}

      {query.isError && (
        <div className="notice notice-error">
          <span>Не удалось построить пространство применимости.</span> {query.error instanceof Error && query.error.message}
        </div>
      )}

      {data && !query.isLoading && (
        <>
          <div className="metric-grid">
            <div className="metric-box">
              <div className="metric-label">
                Hotelling T² (порог 95%)
              </div>
              <div className="metric-value metric-value-sm">
                {data.t_squared.toFixed(2)}{" "}
                <span className="metric-unit">
                  / {data.t_squared_limit_95.toFixed(2)}
                </span>
              </div>
            </div>

            <div className="metric-box">
              <div className="metric-label">
                Q-residual (порог 95%)
              </div>
              <div className="metric-value metric-value-sm">
                {data.q_residual.toFixed(2)}{" "}
                <span className="metric-unit">
                  / {data.q_residual_limit_95.toFixed(2)}
                </span>
              </div>
            </div>

            <div className="metric-box">
              <div className="metric-label">
                Координаты проекции
              </div>
              <div className="metric-value metric-value-sm">
                PC1: {data.sample_pc1.toFixed(2)}, PC2: {data.sample_pc2.toFixed(2)}
              </div>
            </div>
          </div>

          <div className="chart-box-lg">
            <Chart data={chartTraces} layout={chartLayout} />
          </div>

          {data.top_contributions && data.top_contributions.length > 0 && (
            <div>
              <div
                className="cluster-between clickable"
                onClick={() => setShowContributions(!showContributions)}
              >
                <span className="inset-heading">
                  Вклад спектральных линий в невязку (Influence decomposition)
                </span>
                <span className="icon-accent text-small">
                  {showContributions ? "Скрыть" : "Показать"}
                </span>
              </div>

              {showContributions && (
                <div className="contribution-grid">
                  {data.top_contributions.map((c, idx) => (
                    <div key={idx} className="contribution-item">
                      <div>
                        <strong>{c.species}</strong> ({c.line_wl_nm.toFixed(2)} нм)
                        <div className="metric-note">
                          {c.deviation_direction === "high" ? "Превышение нормы" : "Ниже нормы"}
                        </div>
                      </div>
                      <span className={c.contribution_percent > 30 ? "status-danger" : undefined}>
                        {c.contribution_percent.toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
