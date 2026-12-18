import { Icon } from "./Icon";
import "./AnalysisSteps.css";

const steps = ["Спектр", "Распознавание", "Результат"];

/** Where the visitor is and what to press next. */
export function AnalysisSteps({ spectrum, results, busy, offline }: {
  spectrum: "none" | "loading" | "failed" | "ready";
  /** One entry per requested model: its detected elements, or undefined without an answer. */
  results: (string[] | undefined)[];
  busy?: "recognition" | "restore";
  offline: boolean;
}) {
  const detected = !busy && spectrum === "ready" ? results.find(Boolean) : undefined;
  const current = detected ? 2 : spectrum === "ready" ? 1 : 0;
  const advice =
    spectrum === "loading" ? "Загружаем спектр…"
    : spectrum === "failed" ? "Спектр не открылся. Повторите загрузку или выберите другой."
    : spectrum === "none"
      ? offline ? "Сервер не отвечает. Проверьте, что приложение запущено."
        : import.meta.env.VITE_DEMO ? "Откройте готовый пример." : "Откройте готовый пример или загрузите свой файл."
    : busy === "restore" ? "Открываем сохранённый результат…"
    : busy ? "Модель сопоставляет спектр с линиями элементов…"
    : !results.length ? "Спектр готов. Нажмите «Распознать элементы»."
    : !detected ? "Результат не получен. Причина указана под графиком."
    : results.length > 1
      ? results.every(Boolean) ? "Готово. Сравните ответы моделей под графиком." : "Ответили не все модели. Подробности под графиком."
    : detected.length ? `Найдено: ${detected.join(", ")}. Нажмите на символ над графиком, чтобы увидеть линии элемента.`
    : "Ни одна оценка не достигла порога. Это не доказывает, что элементов нет.";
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
