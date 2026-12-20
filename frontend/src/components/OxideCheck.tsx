import { assayCheck } from "../lib/assayValidation";
import { Icon } from "./Icon";
import "./research-cards.css";

/** Result of the one-shot ChemCam check; nothing for model versions that were not checked. */
export function OxideCheck({ modelVersion, species }: { modelVersion: string; species: string }) {
  const check = assayCheck(modelVersion, species);
  if (!check) return null;
  return (
    <div className={`oxide-check text-xs ${check.confirmed ? "status-success" : "status-warning"}`}>
      <Icon name={check.confirmed ? "check" : "info"} size={14} />
      <span>
        Проверка на ChemCam {check.confirmed ? "пройдена" : "не пройдена"}, средняя ошибка {check.mae.toFixed(1)} мас.%
      </span>
    </div>
  );
}
