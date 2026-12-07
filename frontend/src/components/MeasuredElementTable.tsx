import type { MeasuredPredictionElement } from "../api/client";

const REASON_EXPLANATIONS: Record<string, string> = {
  unsupported_by_profile:
    "Элемент не входит в набор определяемых данным приборным профилем",
  low_snr:
    "Низкое отношение сигнал/шум аналитических линий (недостаточно для надёжного подтверждения)",
  coverage_gap:
    "Пропуск или неполное спектральное покрытие в области аналитических линий элемента",
  line_not_detected:
    "Характерные спектральные линии не зафиксированы выше уровня фонового шума",
  threshold_not_met:
    "Отклик модели ниже установленного порога обнаружения",
  out_of_bounds:
    "Длина волны находится вне калиброванного диапазона профиля",
};

function formatReason(reason: string | null | undefined): string {
  if (!reason) return "—";
  return REASON_EXPLANATIONS[reason] ?? `Ограничение: ${reason}`;
}

/** Per-element decisions of an instrument profile: score, threshold and the reason for a refusal. */
export function MeasuredElementTable({ predictions }: { predictions: MeasuredPredictionElement[] }) {
  return (
    <div className="table-scroll" tabIndex={0} aria-label="Таблица оценок элементов"><table className="table-compact measured-element-table"><thead><tr><th scope="col">Элемент</th><th scope="col">Статус профиля</th><th scope="col">Обнаружение</th><th scope="col">Score</th><th scope="col">Порог</th><th scope="col">Line SNR</th><th scope="col">Диагностика и причина</th></tr></thead><tbody>{predictions.map((item) => <tr key={item.element}><th scope="row">{item.element}</th><td><span className={`badge ${item.status === "evaluated" ? "badge-info" : "badge-warning"}`}>{item.status === "evaluated" ? "Оценен" : "Не поддерживается"}</span></td><td><span className={`badge ${item.status === "evaluated" && item.accepted && item.detected === true ? "badge-success" : item.status === "evaluated" && item.accepted && item.detected === false ? "badge-neutral" : "badge-warning"}`}>{item.status === "evaluated" && item.accepted && item.detected === true ? "Обнаружен" : item.status === "evaluated" && item.accepted && item.detected === false ? "Не обнаружен" : "Не определено"}</span></td><td className="mono">{item.score?.toFixed(4) ?? "—"}</td><td className="mono">{item.threshold?.toFixed(4) ?? "—"}</td><td className="mono">{item.line_snr?.toFixed(2) ?? "—"}</td><td>{formatReason(item.reason)}{item.reason && <small><code>код: {item.reason}</code></small>}</td></tr>)}</tbody></table></div>
  );
}
