import { Icon } from "./Icon";
import "./AnalysisSteps.css";

const steps = ["Спектр", "Распознавание", "Результат"];

/** Where the visitor is and what to press next. */
export function AnalysisSteps({ hasSpectrum, recognizing, detected }: {
  hasSpectrum: boolean;
  recognizing: boolean;
  detected?: string[];
}) {
  const current = detected ? 2 : hasSpectrum ? 1 : 0;
  const advice = detected
    ? detected.length
      ? `Найдены ${detected.join(", ")}. Нажмите на символ над графиком, чтобы увидеть его линии.`
      : "Ни одна оценка не достигла порога. Это не доказывает, что элементов нет."
    : recognizing ? "Модель сопоставляет спектр с линиями элементов…"
    : hasSpectrum ? "Спектр готов. Нажмите «Распознать элементы»."
    : "Откройте готовый пример или загрузите свой файл.";
  return (
    <div className="analysis-steps">
      <ol aria-label="Шаги анализа">
        {steps.map((step, index) => (
          <li key={step} data-state={index < current || detected ? "done" : index === current ? "current" : "next"}
            aria-current={index === current ? "step" : undefined}>
            <span className="analysis-step-mark" aria-hidden="true">
              {index < current || detected ? <Icon name="check" size={14} /> : index + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
      <p>{advice}</p>
    </div>
  );
}
