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

export type CheckedOxide = keyof typeof oxides;
export const checkedOxides = oxides;

export function assayCheck(modelVersion: string, species: string) {
  if (modelVersion !== CHECKED_VERSION || !(species in oxides)) return null;
  const entry = oxides[species as CheckedOxide];
  return { confirmed: entry.verdict.confirmed, mae: entry.v4.mae };
}
