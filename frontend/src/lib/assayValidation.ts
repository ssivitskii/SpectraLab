import { oxides } from "../../../reports/chemcam_assay_external_v1/summary.json";

/** Model version the one-shot calib_2021 check was run on; other versions were not checked. */
const CHECKED_VERSION = "4";

export const oxideLabels: Record<string, { display: string; name: string }> = {
  FeOT: { display: "FeO(T)", name: "Общее железо" },
  MgO: { display: "MgO", name: "Оксид магния" },
  CaO: { display: "CaO", name: "Оксид кальция" },
  TiO2: { display: "TiO₂", name: "Диоксид титана" },
  SiO2: { display: "SiO₂", name: "Диоксид кремния" },
  Al2O3: { display: "Al₂O₃", name: "Оксид алюминия" },
};

const domains: Record<string, { label: string; badge: string }> = {
  in_domain: { label: "В калибровке", badge: "badge-success" },
  near_boundary: { label: "На границе калибровки", badge: "badge-warning" },
  out_of_domain: { label: "Вне калибровки", badge: "badge-danger" },
  partial: { label: "Не все оксиды", badge: "badge-warning" },
  below_lod: { label: "Ниже предела обнаружения", badge: "" },
  not_covered: { label: "Не хватает диапазона спектра", badge: "" },
  no_signal: { label: "Нет сигнала линий", badge: "" },
  insufficient_calibration: { label: "Мало образцов для интервала", badge: "" },
};

/** Where the sample lies relative to the calibration standards, or why there is no estimate. */
export const domainStatus = (status: string) => domains[status] ?? { label: "Нет оценки", badge: "" };

export type CheckedOxide = keyof typeof oxides;
export const checkedOxides = oxides;

export function assayCheck(modelVersion: string, species: string) {
  if (modelVersion !== CHECKED_VERSION || !(species in oxides)) return null;
  const entry = oxides[species as CheckedOxide];
  return { confirmed: entry.verdict.confirmed, mae: entry.v4.mae };
}
