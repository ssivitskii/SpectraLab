import { useMemo, useState } from "react";
import type { Data } from "plotly.js";
import { Chart } from "./Chart";
import { chartColors } from "./chartTheme";
import { Icon } from "./Icon";
import { ShotRelief } from "./ShotRelief";
import { ceilingAxisRange, spikeCeiling } from "./plotData";
import type { SeriesAggregatePoint, SeriesShotDiagnostic } from "../api/client";

// Photon tokens with alpha (chartColors has no alpha variants): --muted #a7b8c2, --danger #f2a5a5, --accent #67d5db.
const ACCEPTED_SHOT = "rgba(167, 184, 194, 0.2)";
/* Legend swatch for accepted shots: same --muted hue, stronger so it reads on --input. */
const ACCEPTED_LEGEND = "rgba(167, 184, 194, 0.6)";
const REJECTED_SHOT = "rgba(242, 165, 165, 0.35)";
const MAD_BAND_FILL = "rgba(103, 213, 219, 0.18)";

export function SeriesChart({
  aggregate,
  shots,
  previewShots,
  previewWavelengths,
  activeShotNumber,
  units = "nm",
}: {
  aggregate?: SeriesAggregatePoint[] | null;
  shots?: SeriesShotDiagnostic[];
  previewShots?: { shotNumber: number; values: number[] }[];
  previewWavelengths?: number[];
  activeShotNumber?: number | null;
  units?: string;
}) {
  const [showMadBand, setShowMadBand] = useState(true);
  const [showRawShots, setShowRawShots] = useState(true);
  const [showRelief, setShowRelief] = useState(false);

  const plotData = useMemo<Data[]>(() => {
    const traces: Data[] = [];

    // 1. Individual shot traces (if raw data available)
    if (showRawShots && previewShots && previewWavelengths && previewWavelengths.length > 0) {
      const diagMap = new Map<number, SeriesShotDiagnostic>();
      if (shots) {
        for (const s of shots) {
          diagMap.set(s.shot_number, s);
        }
      }

      for (const shot of previewShots) {
        const diag = diagMap.get(shot.shotNumber);
        const isRejected = diag?.status === "rejected_quality";
        const isActive = activeShotNumber === shot.shotNumber;

        let lineColor = isRejected ? REJECTED_SHOT : ACCEPTED_SHOT;
        let lineWidth = 1;

        if (isActive) {
          lineColor = isRejected ? chartColors.active : chartColors.observed;
          lineWidth = 2.5;
        }

        traces.push({
          x: previewWavelengths,
          y: shot.values,
          type: "scatter",
          mode: "lines",
          name: `Выстрел #${shot.shotNumber} (${isRejected ? "отклонён" : "принят"})`,
          line: {
            color: lineColor,
            width: lineWidth,
            dash: isRejected ? "dot" : "solid",
          },
          hoverinfo: "name+x+y",
          showlegend: isActive,
        });
      }
    }

    // 2. MAD Dispersion band (filled area around median)
    if (showMadBand && aggregate && aggregate.length > 0) {
      const wave = aggregate.map((p) => p.wavelength_nm);
      const upper = aggregate.map((p) => p.intensity + p.intensity_mad);
      const lower = aggregate.map((p) => Math.max(0, p.intensity - p.intensity_mad));

      traces.push({
        x: wave,
        y: upper,
        type: "scatter",
        mode: "lines",
        line: { color: "transparent", width: 0 },
        showlegend: false,
        hoverinfo: "skip",
      });

      traces.push({
        x: wave,
        y: lower,
        type: "scatter",
        mode: "lines",
        fill: "tonexty",
        fillcolor: MAD_BAND_FILL,
        line: { color: "transparent", width: 0 },
        name: "Разброс ±1 MAD",
        hoverinfo: "skip",
      });
    }

    // 3. Robust Pointwise Median Aggregate
    if (aggregate && aggregate.length > 0) {
      traces.push({
        x: aggregate.map((p) => p.wavelength_nm),
        y: aggregate.map((p) => p.intensity),
        type: "scatter",
        mode: "lines",
        name: "Медиана годных выстрелов",
        line: {
          color: chartColors.observed,
          width: 2.5,
        },
        hoverinfo: "name+x+y",
      });
    }

    return traces;
  }, [aggregate, shots, previewShots, previewWavelengths, showMadBand, showRawShots, activeShotNumber]);

  // Highest plotted value per wavelength, so a lone artifact pixel repeated in every shot
  // (the ChemCam edge pixel) still counts as one sample and does not flatten the plot.
  const yRange = useMemo(() => {
    const highest = new Map<number, number>();
    let lowest = Infinity;
    const add = (nm: number, value: number) => {
      if (!Number.isFinite(value)) return;
      highest.set(nm, Math.max(highest.get(nm) ?? value, value));
      lowest = Math.min(lowest, value);
    };
    aggregate?.forEach((p) => {
      add(p.wavelength_nm, p.intensity + p.intensity_mad);
      add(p.wavelength_nm, Math.max(0, p.intensity - p.intensity_mad));
    });
    if (previewWavelengths)
      previewShots?.forEach((shot) => shot.values.forEach((value, i) => add(previewWavelengths[i], value)));
    const ceiling = spikeCeiling([...highest.values()]);
    return ceiling === undefined ? undefined : ceilingAxisRange(Math.min(lowest, ceiling), ceiling);
  }, [aggregate, previewShots, previewWavelengths]);

  // The relief needs the single shots, which only the file opened in this tab has.
  const viewSwitch = previewWavelengths && previewShots && previewShots.length > 1 && (
    <div className="segmented-control" role="group" aria-label="Вид серии">
      <button type="button" aria-pressed={!showRelief} onClick={() => setShowRelief(false)}>График</button>
      <button type="button" aria-pressed={showRelief} onClick={() => setShowRelief(true)}>3D-рельеф</button>
    </div>
  );

  if (viewSwitch && showRelief) {
    return (
      <div className="series-chart-wrapper">
        {viewSwitch}
        <ShotRelief wavelengths={previewWavelengths} shots={previewShots} diagnostics={shots} activeShotNumber={activeShotNumber} />
      </div>
    );
  }

  return (
    <div className="series-chart-wrapper">
      {viewSwitch}
      <div className="chart-toolbar cluster">
        {aggregate && (
          <button
            type="button"
            className={`pill ${showMadBand ? "pill-active" : ""}`}
            onClick={() => setShowMadBand(!showMadBand)}
            aria-pressed={showMadBand}
          >
            <Icon name="activity" size={14} />
            <span>Разброс выстрелов (±1 MAD)</span>
          </button>
        )}
        {previewShots && previewShots.length > 0 && (
          <button
            type="button"
            className={`pill ${showRawShots ? "pill-active" : ""}`}
            onClick={() => setShowRawShots(!showRawShots)}
            aria-pressed={showRawShots}
          >
            <Icon name="layers" size={14} />
            <span>Все выстрелы ({previewShots.length})</span>
          </button>
        )}
        <div className="cluster text-small text-muted series-legend">
          <span className="series-legend-item">
            <span className="legend-sample" style={{ color: chartColors.observed }} />
            Медиана
          </span>
          {previewShots && (
            <>
              <span className="series-legend-item">
                <span className="legend-sample" style={{ color: ACCEPTED_LEGEND }} />
                Принятые
              </span>
              <span className="series-legend-item">
                <span className="legend-sample is-dotted" style={{ color: chartColors.active }} />
                Отклонённые
              </span>
            </>
          )}
        </div>
      </div>
      <Chart
        data={plotData}
        label="Спектральный график серии выстрелов"
        layout={{
          // Series are named by the legend chips and toggles above the plot.
          showlegend: false,
          xaxis: { title: { text: `Длина волны, ${units === "nm" ? "нм" : units}` } },
          yaxis: {
            title: { text: "Интенсивность" },
            ...(yRange && { range: yRange, autorange: false }),
          },
        }}
      />
    </div>
  );
}

