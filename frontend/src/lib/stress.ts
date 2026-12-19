/** The stress map: how many of the same mixtures each model gets fully right. Built by `make stress-map`. */
export type StressMap = {
  shifts_nm: number[];
  snr_db: (number | null)[];
  noise_seeds: number[];
  mixtures: number;
  spectra_per_cell: number;
  training_splits: Record<string, string | null>;
  models: Record<string, { exact: number[][]; with_missed: number[][]; with_extra: number[][] }>;
};

export const shifts = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
export const noises: { snr: number | null; name: string }[] = [
  { snr: null, name: "нет" },
  { snr: 20, name: "слабый" },
  { snr: 10, name: "заметный" },
  { snr: 0, name: "сильный" },
  { snr: -5, name: "очень сильный" },
  { snr: -10, name: "предельный" },
];
/** Models learned from spectra no noisier than this; further right is unknown territory for them. */
export const TRAINED_NOISE = 2;

export const samples = [["H", "Na", "Fe"], ["Mg", "Ca", "Fe"], ["He", "Na", "Ca"]];

export const contestants: Record<string, { name: string; why: string }> = {
  "builtin-nnls": { name: "Шаблоны", why: "Накладывает готовые шаблоны элементов. Пик сдвинулся — шаблон уже не совпадает." },
  "baseline-nnls": { name: "Шаблоны с подбором порогов", why: "Те же шаблоны, но пороги подобраны по примерам, поэтому держится чуть дольше." },
  "logistic-ovr": { name: "Регрессия по всему спектру", why: "Смотрит на весь спектр сразу: шум почти не мешает, а сдвиг сбивает." },
  "random-forest": { name: "Случайный лес", why: "Решает по отдельным точкам спектра. Сдвинулся пик — нужные точки пусты." },
  "line-logistic": { name: "Регрессия по окнам линий", why: "Смотрит не в точку, а в окно вокруг каждой линии. При умеренном шуме надёжно держит самый большой сдвиг." },
  "line-logistic-robust": { name: "Поиск слабых следов", why: "Её учили замечать слабые следы элементов, поэтому в шуме она видит лишнее." },
};

export const stressPath = (elements: string[], shiftNm: number, snrDb: number | null) =>
  `/stress?${new URLSearchParams([...elements.map((element) => ["element", element]), ["shift_nm", String(shiftNm)], ...(snrDb === null ? [] : [["snr_db", String(snrDb)]])])}`;

export type Verdict = { missed: string[]; extra: string[] };
export function verdict(truth: string[], detected: string[]): Verdict {
  return {
    missed: truth.filter((element) => !detected.includes(element)),
    extra: detected.filter((element) => !truth.includes(element)),
  };
}

/** The last shift before the first one where fewer than 95% of the spectra are fully right. */
export function holdsUpTo(map: StressMap, model: string, row: number): number | null {
  const good = map.models[model].exact[row].map((count) => count / map.spectra_per_cell >= 0.95);
  const broken = good.indexOf(false);
  return broken === 0 ? null : map.shifts_nm[(broken < 0 ? good.length : broken) - 1];
}
