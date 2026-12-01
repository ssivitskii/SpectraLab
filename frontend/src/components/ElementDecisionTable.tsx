import type { Prediction } from "../api/client";
import "./ElementDecisionTable.css";

function scoreLabel(value: number) {
  const magnitude = Math.abs(value);
  if (magnitude >= 1e5 || (magnitude > 0 && magnitude < 1e-4)) return value.toExponential(3);
  return value.toFixed(4);
}

export function ElementDecisionTable({ result }: { result: Prediction }) {
  if (result.scores.length === 0) return <p className="muted">Оценки элементов недоступны.</p>;

  const values = result.scores.flatMap(({ element, value }) => [value, result.thresholds[element]]);
  const finiteValues = values.filter(Number.isFinite);
  const min = Math.min(0, ...finiteValues);
  const max = Math.max(0, ...finiteValues);
  const magnitude = Math.max(-min, max);
  // Scale before subtracting so opposite, large finite scores still fit one axis.
  function position(value: number) {
    if (magnitude === 0) return 0;
    return 100 * ((value / magnitude - min / magnitude) / (max / magnitude - min / magnitude));
  }
  const zero = position(0);

  return (
    <figure className="decision-table">
      <figcaption className="decision-legend">
        <span><i className="decision-legend-value" aria-hidden="true" />Оценка модели</span>
        <span><i className="decision-legend-threshold" aria-hidden="true" />Порог элемента</span>
        <span className="decision-scale">
          Общая шкала {min === max ? scoreLabel(min) : `${scoreLabel(min)} … ${scoreLabel(max)}`}
        </span>
      </figcaption>
      <table aria-label="Оценки элементов и пороги модели">
        <thead>
          <tr>
            <th scope="col">Элемент</th>
            <th scope="col">Оценка</th>
            <th scope="col">Порог</th>
            <th scope="col">Решение</th>
          </tr>
        </thead>
        <tbody>
          {result.scores.map(({ element, value }) => {
            const threshold = result.thresholds[element];
            const detected = result.detected_elements.includes(element);
            const hasScore = Number.isFinite(value);
            const hasThreshold = Number.isFinite(threshold);
            const point = hasScore ? position(value) : zero;
            return (
              <tr key={element}>
                <th scope="row">{element}</th>
                <td>
                  <div className="decision-score">
                    <span className="decision-track" aria-hidden="true">
                      <span className="decision-fill" style={{
                        left: `${Math.min(zero, point)}%`,
                        width: `${Math.abs(zero - point)}%`,
                      }} />
                      {min < 0 && max > 0 && <span className="decision-zero" style={{ left: `${zero}%` }} />}
                      {hasThreshold && <span className="decision-threshold" style={{ left: `${position(threshold)}%` }} />}
                    </span>
                    <span title={hasScore ? String(value) : undefined}>{hasScore ? scoreLabel(value) : "—"}</span>
                  </div>
                </td>
                <td title={hasThreshold ? String(threshold) : undefined}>
                  {hasThreshold ? scoreLabel(threshold) : "—"}
                </td>
                <td className={detected ? "decision-present" : "decision-absent"}>
                  {detected ? "Обнаружен" : "Не обнаружен"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </figure>
  );
}
