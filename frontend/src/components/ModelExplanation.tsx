import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import type { Prediction } from "../api/client";
import { elementNames } from "../elementNames";
import { describeScore, modelMethod, resultModelMethod } from "../modelMethods";
import { Icon } from "./Icon";
import "./ModelExplanation.css";

const scoreNumber = new Intl.NumberFormat("ru", { maximumSignificantDigits: 5 });
const nm = new Intl.NumberFormat("ru", { minimumFractionDigits: 3, maximumFractionDigits: 4 });

function scoreText(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return "—";
  const magnitude = Math.abs(value);
  if (magnitude > 0 && (magnitude < 0.0001 || magnitude >= 100000)) {
    return value.toExponential(4).replace(".", ",");
  }
  return scoreNumber.format(value);
}

export function ModelExplanation({ result }: { result: Prediction }) {
  const location = useLocation();
  const [picked, setPicked] = useState("");
  const method = resultModelMethod(result);
  const scoreMeaning = method?.score ?? describeScore(result.score_kind);
  const symbols = [...new Set([...result.scores.map(row => row.element), ...result.detected_elements])];
  const element = symbols.includes(picked) ? picked : result.detected_elements[0] ?? symbols[0];
  const detected = result.detected_elements.includes(element);
  const score = result.scores.find(row => row.element === element)?.value;
  const threshold = result.thresholds[element];
  const canCompare = score !== undefined && Number.isFinite(score) && Number.isFinite(threshold);
  const roundedTie = canCompare && score !== threshold && scoreText(score) === scoreText(threshold);
  const matches = result.matched_reference_lines.filter(line => line.element === element);
  const closest = matches.reduce<typeof matches[number] | undefined>(
    (best, line) => !best || line.delta_nm < best.delta_nm ? line : best, undefined,
  );
  const analysisParams = new URLSearchParams(location.search);
  if (result.prediction_id && analysisParams.get("spectrum") === result.spectrum_id
      && analysisParams.get("prediction") !== result.prediction_id) {
    analysisParams.set("prediction", result.prediction_id);
    analysisParams.delete("peak");
    analysisParams.delete("line");
  }
  const returnTo = location.pathname === "/analysis"
    ? location.pathname + (analysisParams.size ? "?" + analysisParams : "") + "#recognition-results" : undefined;
  const linkLabel = method ? "Признаки и устройство модели"
    : modelMethod(result.model_id) ? "Справка о текущей версии модели" : "Справочник моделей";

  return (
    <details className="model-explanation">
      <summary><Icon name="sliders" size={16} />Как модель приняла решение</summary>
      <div className="model-explanation-body">
        <div className="model-explanation-method">
          <h3>{method?.title ?? result.model_id}</h3>
          {method
            ? <p>{method.features}</p>
            : <p>Описание входных признаков для этой версии модели отсутствует.</p>}
        </div>
        {element && <>
          <label className="model-explanation-choice">
            Элемент для разбора
            <select value={element} onChange={event => setPicked(event.target.value)}>
              {symbols.map(symbol => <option key={symbol} value={symbol}>
                {symbol}{elementNames[symbol] ? ` · ${elementNames[symbol]}` : ""}
              </option>)}
            </select>
          </label>
          <div className="model-explanation-reading" aria-live="polite">
            <dl aria-label={`Решение для ${element}`}>
              <div><dt>Оценка</dt><dd>{roundedTie ? String(score).replace(".", ",") : scoreText(score)}</dd></div>
              <div><dt>Порог {element}</dt><dd>{roundedTie ? String(threshold).replace(".", ",") : scoreText(threshold)}</dd></div>
              <div><dt>Решение модели</dt><dd className={detected ? "reading-positive" : undefined}>
                {detected ? "Обнаружен" : "Не обнаружен"}
              </dd></div>
            </dl>
            {canCompare && (score >= threshold) === detected && <p>
              {score === threshold
                ? "Оценка равна порогу. Правило включает элемент и при равенстве."
                : detected
                  ? `Оценка выше порога, поэтому модель включила ${element} в результат.`
                  : `Оценка ниже порога включения ${element}.`}
            </p>}
            {!canCompare && <p>В записи недостаточно чисел для сравнения оценки с порогом.</p>}
            {canCompare && (score >= threshold) !== detected && <p>
              Решение в сохранённой записи расходится с результатом сравнения этих чисел.
            </p>}
            {closest && <p className="model-explanation-line">
              <strong>Проверка по справочнику.</strong> Ближайшее совпадение для {element} — линия {nm.format(closest.wavelength_nm)} нм
              и пик {nm.format(closest.observed_peak_nm)} нм. Расхождение {nm.format(closest.delta_nm)} нм.
              Поиск таких совпадений выполняется после решения модели.
            </p>}
          </div>
        </>}
        {scoreMeaning && <p className="model-explanation-score"><strong>Смысл оценки.</strong> {scoreMeaning}</p>}
        <Link className="model-explanation-link" to={`/methods?model=${encodeURIComponent(result.model_id)}`}
          state={returnTo ? { returnTo } : undefined}>
          {linkLabel} <Icon name="arrowRight" size={15} />
        </Link>
      </div>
    </details>
  );
}
