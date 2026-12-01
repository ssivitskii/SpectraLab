export type ModelMethod = {
  id: string;
  title: string;
  algorithm: string;
  features: string;
  scoreKind: string;
  score: string;
  training: string;
  limitation: string;
};

// These fields describe the standard implementations in spectralab_ml.models.
// A saved prediction supplies its own version, score scale, thresholds and decisions.
const scores = {
  nnls_coefficient_times_fit_quality:
    "Вес шаблона умножается на качество подгонки всей смеси. Чем больше остаток между спектром и суммой шаблонов, тем ниже оценка.",
  logistic_decision_function:
    "Взвешенная сумма интенсивностей со свободным членом. Она может быть отрицательной. У каждого элемента свой порог.",
  line_logistic_decision_function:
    "Взвешенная сумма признаков линий со свободным членом. Она может быть отрицательной. Порог задаётся отдельно для каждого элемента.",
  random_forest_uncalibrated_vote_fraction:
    "Средняя по деревьям доля положительного класса в листьях, куда попал образец. Значение лежит между 0 и 1.",
  cnn_multilabel_logits:
    "Для каждого элемента сеть выдаёт логит — число на собственной шкале, которое сравнивается с порогом.",
  sigmoid_calibrated_probability_synthetic_development:
    "Сигмоидная калибровка переводит исходную оценку в вероятность по отдельной синтетической выборке. Калибровка относится к условиям этой выборки.",
  temperature_scaled_probability_synthetic_development:
    "Температурная калибровка переводит исходную оценку в вероятность. Масштаб для каждого элемента подобран на отдельной синтетической выборке.",
};

function scoreInfo(scoreKind: keyof typeof scores) {
  return { scoreKind, score: scores[scoreKind] };
}

const nnls = {
  algorithm: "Метод неотрицательных наименьших квадратов (NNLS) подбирает веса чистых элементов так, чтобы сумма их шаблонов воспроизвела измеренный спектр.",
  features: "Используются интенсивности на всей сетке. Спектр и шаблоны приводятся к общей шкале длин волн и нормируются одинаково.",
  ...scoreInfo("nnls_coefficient_times_fit_quality"),
  limitation: "Сдвиг пиков относительно справочника ухудшает совпадение. Коэффициенты показывают вклад шаблонов в нормированный сигнал.",
};

export const modelMethods: readonly ModelMethod[] = [
  {
    id: "builtin-nnls",
    title: "NNLS по справочнику",
    ...nnls,
    training: "Обучающая выборка не требуется. Шаблон каждого элемента строится из справочных линий. Во встроенной версии 1 для всех элементов установлен порог 0,20.",
  },
  {
    id: "baseline-nnls",
    title: "NNLS с подбором порогов",
    ...nnls,
    training: "Шаблоны строятся из справочника. На отдельной выборке для каждого элемента подбирается порог по F1. Если в ней встречается только один класс, сохраняется исходный порог.",
  },
  {
    id: "logistic-ovr",
    title: "Логистическая регрессия по всему спектру",
    algorithm: "Для каждого элемента решается отдельная задача «есть или нет». Регрессия учится усиливать одни участки спектра и ослаблять другие.",
    features: "Каждый отсчёт на общей равномерной сетке служит отдельным признаком. В базовом профиле сетка 350–800 нм с шагом 0,05 нм даёт 9 001 признак.",
    ...scoreInfo("logistic_decision_function"),
    training: "Веса подбираются на размеченных синтетических смесях с балансировкой классов. Порог для каждого элемента выбирается на отдельной выборке по F1.",
    limitation: "Вес относится к определённой длине волны. При сдвиге шкалы пик может оказаться в соседнем отсчёте и изменить решение.",
  },
  {
    id: "line-logistic",
    title: "Логистическая регрессия по линиям",
    algorithm: "Классификатор каждого элемента оценивает сочетание признаков всех выбранных справочных линий.",
    features: "В окнах ±0,2, ±0,6 и ±1,2 нм измеряют среднюю интенсивность и 90-й перцентиль. Из каждой величины вычитают медианный фон на расстоянии 1,6–2,5 нм. В демонстрационном справочнике 29 позиций дают 174 признака.",
    ...scoreInfo("line_logistic_decision_function"),
    training: "Преобразование arcsinh сжимает большие значения. Масштаб признаков и веса регрессии определяются на обучающих спектрах. Пороги по F1 подбираются на отдельной выборке.",
    limitation: "Пик может сместиться внутри окна и всё ещё дать сигнал. Если в окно попадает линия другого элемента, она тоже влияет на признаки.",
  },
  {
    id: "line-logistic-robust",
    title: "Линии слабых компонентов",
    algorithm: "Отдельная регрессия для каждого элемента получает только признаки около его собственных справочных линий.",
    features: "Для элемента выбираются до шести линий. У каждой измеряются 90-й перцентиль и средняя интенсивность над локальным фоном в трёх окнах. Получается до 36 признаков на элемент.",
    ...scoreInfo("line_logistic_decision_function"),
    training: "В демонстрационном обучении меняют соотношение компонентов, фон и сдвиг шкалы. Масштаб признаков оценивается на обучающих данных, индивидуальные пороги — на отдельной выборке по F1.",
    limitation: "При большом сдвиге шкалы возможны ложные обнаружения. Чувствительность к слабому сигналу проверялась на синтетических смесях.",
  },
  {
    id: "random-forest",
    title: "Случайный лес",
    algorithm: "Каждое дерево последовательно проверяет интенсивности на выбранных длинах волн. Лес объединяет ответы деревьев по каждому элементу.",
    features: "На вход подаётся весь нормированный спектр на равномерной сетке. При обучении дерево само выбирает, какие отсчёты и границы интенсивности использовать.",
    ...scoreInfo("random_forest_uncalibrated_vote_fraction"),
    training: "Деревья обучаются на повторных выборках размеченных синтетических смесей. Рабочие пороги по F1 подбираются на отдельной выборке.",
    limitation: "Состав обучающей выборки влияет на частоты в листьях. Для спектров нового прибора связь этих частот с присутствием элемента проверяют отдельно.",
  },
  {
    id: "cnn-1d",
    title: "Одномерная свёрточная сеть",
    algorithm: "Два свёрточных слоя ищут локальные фрагменты сигнала. Операции выбора максимума сохраняют сильные отклики, а выходной слой оценивает каждый элемент.",
    features: "Вход — последовательность нормированных интенсивностей. Фильтры проходят по соседним отсчётам и учатся выделять характерные формы пиков.",
    ...scoreInfo("cnn_multilabel_logits"),
    training: "Фильтры и выходной слой обучаются на размеченных синтетических спектрах. Для каждого элемента отдельно подбирается порог по F1.",
    limitation: "Для запуска нужны обученные веса и PyTorch. Область применения зависит от спектров, на которых обучена сеть.",
  },
];

export function modelMethod(id: string): ModelMethod | undefined {
  return modelMethods.find(method => method.id === id);
}

export function describeScore(scoreKind: string): string | undefined {
  return Object.hasOwn(scores, scoreKind) ? scores[scoreKind as keyof typeof scores] : undefined;
}

export function resultModelMethod(record: {
  model_id: string;
  model_version: string;
  model_origin?: string;
  score_kind: string;
  calibrated: boolean;
}): ModelMethod | undefined {
  const method = modelMethod(record.model_id);
  const score = describeScore(record.score_kind);
  if (!method || !score || record.model_version !== "1") return undefined;
  if (record.model_origin !== undefined) {
    const knownOrigin = method.id === "builtin-nnls"
      ? record.model_origin === "built-in deterministic reference baseline"
      : record.model_origin.startsWith("trusted local artifact; data=");
    if (!knownOrigin) return undefined;
  }
  if (!record.calibrated) return record.score_kind === method.scoreKind ? method : undefined;
  if (!["logistic-ovr", "line-logistic", "line-logistic-robust", "random-forest"].includes(method.id)) {
    return undefined;
  }
  if (record.score_kind === "sigmoid_calibrated_probability_synthetic_development" ||
      record.score_kind === "temperature_scaled_probability_synthetic_development") {
    return { ...method, scoreKind: record.score_kind, score };
  }
  return undefined;
}
