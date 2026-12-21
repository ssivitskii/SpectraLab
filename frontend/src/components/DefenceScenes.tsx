import { useQuery } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import cv from "../../../reports/chemcam_cv_v1/summary.json";
import { assayReportQuery, isAnswered } from "../lib/assayReport";
import { oxideLabels, type CheckedOxide } from "../lib/assayValidation";
import { realSample } from "../lib/realSample";
import { drawShots, drawUnknown, sampleSpectrumQuery, SHOTS_ENDS, UNKNOWN_ENDS } from "../lib/sampleSpectrum";
import { one, questions, stepOf, steps, tasks } from "../lib/show";
import { drawWindow, WINDOW_ENDS } from "../lib/windowScene";
import { Icon, type IconName } from "./Icon";
import { elementColor } from "./peakExamples";
import { reducedMotion } from "./sceneClock";
import { Drawn, Ready } from "./ShowScenes";

const delay = (index: number, step = 110) => ({ "--delay": `${index * step}ms` }) as CSSProperties;
const percent = (value: number) => `${Math.round(value * 100)}%`;

export function UnknownScene() {
  const spectrum = useQuery(sampleSpectrumQuery);
  const draw = useMemo(() => spectrum.data && drawUnknown(spectrum.data), [spectrum.data]);
  return <Ready query={spectrum}>{() => draw && <Drawn draw={draw} ends={UNKNOWN_ENDS} from={0} until={UNKNOWN_ENDS[1]}
    label={`Измеренный спектр образца ${realSample.name}. Над самыми высокими пиками стоят знаки вопроса.`} />}</Ready>;
}

/** The same six tasks open the talk and close it. */
export function TasksScene({ done = false }: { done?: boolean }) {
  return (
    <ol className="show-tasks" data-done={done || undefined}>
      {tasks.map(({ task, result }, index) => (
        <li key={task} style={delay(index, 130)}>
          <span className="show-number" aria-hidden="true">{done ? <Icon name="check" size={22} /> : index + 1}</span>
          <div>
            <h2>{task}</h2>
            {done && <p>{result}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

const COMPUTED = 288;
/** Standards of the composition model: what each part of the measurements is for. */
const splits: { count: number; name: string; use: string }[] = [
  { count: 65, name: "Обучение", use: "модель подбирает веса" },
  { count: 39, name: "Интервалы", use: "насколько она ошибается" },
  { count: 23, name: "Оценка", use: "сравнение версий" },
  { count: 71, name: "Разовая проверка", use: "другие годы съёмки" },
];
const MEASURED = splits.reduce((sum, { count }) => sum + count, 0);

/** One dot is one spectrum; on the second step the same measured dots fly into their parts. */
export function DataScene({ at }: { at: number }) {
  const box = useRef<HTMLDivElement>(null);
  const places = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    const before = places.current;
    places.current = new Map([...(box.current?.querySelectorAll<HTMLElement>("[data-dot]") ?? [])].map((dot) => {
      const now = dot.getBoundingClientRect();
      const was = before.get(dot.dataset.dot!);
      if (was && !reducedMotion())
        dot.animate([{ transform: `translate(${was.x - now.x}px, ${was.y - now.y}px)` }, { transform: "none" }],
          { duration: 900, delay: (Number(dot.dataset.dot) % 71) * 5, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "backwards" });
      return [dot.dataset.dot!, now];
    }));
  }, [at]);
  const dots = (from: number, count: number) => Array.from({ length: count }, (_, index) => <i key={from + index} data-dot={from + index} />);
  if (at === 0)
    return (
      <div className="show-data" ref={box}>
        <section data-kind="computed">
          <h2><strong>{COMPUTED}</strong> расчётных спектров</h2>
          <p>144 состава из 1–3 элементов: H, He, Na, Mg, Ca, Fe. У каждого два варианта шума и ширины линий.</p>
          <div className="show-dots">{Array.from({ length: COMPUTED }, (_, index) => <i key={index} style={delay(index, 3)} />)}</div>
        </section>
        <section>
          <h2><strong>{MEASURED}</strong> измерений</h2>
          <p>Стандарты с известным составом: SiO₂, TiO₂, Al₂O₃, FeO(T), MgO, CaO и другие оксиды.</p>
          <div className="show-dots">{dots(0, MEASURED)}</div>
        </section>
      </div>
    );
  return (
    <div className="show-data" data-split ref={box}>
      {splits.map(({ count, name, use }, index) => (
        <section key={name} data-last={index === 3 || undefined} style={{ flexGrow: Math.max(count, 34) }}>
          <h2><strong>{count}</strong> {name}</h2>
          <p>{use}</p>
          <div className="show-dots">{dots(splits.slice(0, index).reduce((sum, part) => sum + part.count, 0), count)}</div>
        </section>
      ))}
    </div>
  );
}

export function ShotsScene({ at }: { at: number }) {
  const spectrum = useQuery(sampleSpectrumQuery);
  const draw = useMemo(() => spectrum.data && drawShots(spectrum.data), [spectrum.data]);
  return <Ready query={spectrum}>{() => draw && <Drawn draw={draw} ends={SHOTS_ENDS} from={at ? SHOTS_ENDS[1] : 0} until={SHOTS_ENDS[at ? 3 : 1]}
    label={at ? "Выстрелы сходятся в медиану, затем каждый диапазон делится на свою сумму" : "Выстрелы по образцу появляются один за другим, первые пять исчезают"} />}</Ready>;
}

const models: { icon: IconName; title: string; chips: string[]; rows: [string, string][] }[] = [
  { icon: "flask", title: "Элементы в учебных спектрах", chips: ["H", "He", "Na", "Mg", "Ca", "Fe"], rows: [
    ["Модели", "шаблоны, регрессия, случайный лес"],
    ["Данные", "288 расчётных спектров"],
    ["Ответ", "какие элементы есть"],
  ] },
  { icon: "spectrum", title: "Элементы в измерениях", chips: ["Na", "Mg", "Ca", "Fe"], rows: [
    ["Модели", "логистическая регрессия по линиям, для кальция своя модель"],
    ["Обучение", "те же 198 измерений и ещё 4"],
    ["Ответ", "элемент есть или нет"],
  ] },
  { icon: "experiments", title: "Содержание оксидов", chips: ["SiO₂", "Al₂O₃", "MgO", "FeO(T)", "CaO", "TiO₂"], rows: [
    ["Модели", "PLS и гребневая регрессия"],
    ["Обучение", "65 стандартов и 39 для интервалов"],
    ["Ответ", "проценты с интервалом или отказ"],
  ] },
];

export function ModelsScene() {
  return (
    <ul className="show-models">
      {models.map(({ icon, title, chips: names, rows }, index) => (
        <li key={title} style={delay(index, 220)}>
          <Icon name={icon} size={34} />
          <h2>{title}</h2>
          {chips(names)}
          <dl>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        </li>
      ))}
    </ul>
  );
}

/** What each algorithm does with its features, as a small drawing. */
const sketches = {
  sigmoid: <><path d="M4 40H76" data-axis /><path d="M4 38C34 38 36 34 40 22S48 6 76 6" /></>,
  kernel: <><path d="M40 6C60 4 66 18 58 30S30 42 22 32 20 8 40 6Z" />{[[36, 16], [44, 24], [34, 27], [49, 15]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="2.6" />)}{[[8, 10], [12, 38], [70, 8], [72, 34]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="2.6" data-other />)}</>,
  components: <>{[4, 13, 22, 31, 40].flatMap((y) => [12, 32].map((to) => <path key={`${y}-${to}`} d={`M8 ${y}L42 ${to}`} data-axis />))}<path d="M42 12L74 22M42 32L74 22" />{[4, 13, 22, 31, 40].map((y) => <circle key={y} cx="8" cy={y} r="2.4" data-other />)}{[[42, 12], [42, 32], [74, 22]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="3.4" />)}</>,
  line: <><path d="M4 38L76 8" />{[[12, 30], [24, 34], [36, 20], [48, 24], [60, 11], [70, 14]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="2.6" data-other />)}</>,
};
type Engine = { sketch: keyof typeof sketches; name: string; formula: string; chips: string[] };
const engines: { title: string; input: string; features: [string, string]; algorithms: Engine[]; answer: string }[] = [
  { title: "Элементы в учебных спектрах", input: "9 001", features: ["174 признака", "29 линий × 3 окна × 2 числа"], answer: "Есть или нет, порог у каждого элемента свой", algorithms: [
    { sketch: "sigmoid", name: "Логистическая регрессия", formula: "w·x + b > порог", chips: ["H", "He", "Na", "Mg", "Ca", "Fe"] },
  ] },
  { title: "Элементы в измерениях", input: "6 601", features: ["59–84 признака", "линия над фоном и над шумом"], answer: "Оценка от 0 до 1 и свой порог", algorithms: [
    { sketch: "sigmoid", name: "Логистическая регрессия", formula: "σ(w·x + b)", chips: ["Na", "Mg", "Fe"] },
    { sketch: "kernel", name: "4 SVM, ядро RBF", formula: "среднее 4 ответов", chips: ["Ca"] },
  ] },
  { title: "Содержание оксидов", input: "6 144", features: ["Спектр или линии", "весь спектр для PLS, 2–5 линий для регрессии"], answer: "Проценты и интервал 95% или отказ", algorithms: [
    { sketch: "components", name: "PLS", formula: "5, 13, 8 компонент", chips: ["SiO₂", "Al₂O₃", "MgO"] },
    { sketch: "line", name: "Гребневая регрессия", formula: "w·x + b", chips: ["FeO(T)", "CaO", "TiO₂"] },
  ] },
];
const chips = (names: string[]) => <span className="show-chips">{names.map((chip) => <span key={chip} style={{ "--chip": elementColor(chip) } as CSSProperties}>{chip}</span>)}</span>;

/** From the numbers of the instrument to the answer: one row for each kind of model. */
export function EngineScene() {
  return (
    <ul className="show-engine">
      {engines.map(({ title, input, features, algorithms, answer }, row) => (
        <li key={title}>
          <header style={delay(row * 3)}><h2>{title}</h2><p><strong>{input}</strong> чисел спектра</p></header>
          <p style={delay(row * 3 + 1)}><strong>{features[0]}</strong> {features[1]}</p>
          <div style={delay(row * 3 + 2)}>
            {algorithms.map(({ sketch, name, formula, chips: names }) => (
              <section key={name}>
                <svg viewBox="0 0 80 44" aria-hidden="true">{sketches[sketch]}</svg>
                <div><h3>{name}</h3><p><code>{formula}</code>{chips(names)}</p></div>
              </section>
            ))}
          </div>
          <p style={delay(row * 3 + 3)}>{answer}</p>
        </li>
      ))}
    </ul>
  );
}

const training: [string, string, string, string][] = [
  ["Алгоритм", "Логистическая регрессия по окнам", "Логистическая регрессия, для кальция SVM", "PLS и гребневая регрессия"],
  ["Деление данных", "60 / 20 / 20% составов", "120 материалов — веса, 35 — калибровка, 44 — пороги", "65 — веса, 39 — интервалы, 23 — оценка"],
  ["Настройки", "C = 1, признаки приведены к одному масштабу", "C = 1; для кальция C = 10, γ = 0,1/84", "α = 1; у PLS 5, 13 и 8 компонент"],
  ["Как выбраны", "Заданы заранее", "Для кальция сравнили 45 вариантов на группах вне обучения", "Число компонент — проверкой по группам внутри обучения"],
  ["Порог или интервал", "Лучшая F1 на отдельной части", "Калибровка Платта, порог на образцах вне обучения", "По ошибкам на отдельной части, метод split conformal"],
];
export function TrainingScene() {
  return (
    <table className="show-training">
      <thead><tr><td />{engines.map(({ title }) => <th key={title} scope="col">{title}</th>)}</tr></thead>
      <tbody>{training.map(([name, ...values], index) => <tr key={name} style={delay(index)}><th scope="row">{name}</th>{values.map((value, column) => <td key={column}>{value}</td>)}</tr>)}</tbody>
    </table>
  );
}

const chain = [["29", "линий"], ["3", "ширины окна"], ["2", "числа в каждом"], ["174", "признака"]];
export function WindowScene() {
  return (
    <div className="show-window">
      <Drawn draw={drawWindow} ends={WINDOW_ENDS} from={0} until={WINDOW_ENDS[1]}
        label="Пик уезжает на 0,8 нм. Сигнал в заданной точке падает до нуля, сигнал в окне почти не меняется." />
      <ol aria-label="Как получаются признаки">
        {chain.map(([value, name], index) => <li key={name} data-sign={["", "×", "×", "="][index]} style={delay(index, 260)}><strong>{value}</strong> {name}</li>)}
        <li data-sign="→" style={delay(4, 260)}>свой порог для каждого элемента: <strong>есть или нет</strong></li>
      </ol>
    </div>
  );
}

const bar = (value: number) => <span style={{ "--part": Math.min(1, value) } as CSSProperties}><i /></span>;

const detectionOrder = ["Na", "Mg", "Ca", "Fe"] as const;
export function TransferScene() {
  return (
    <table className="show-strengths">
      <thead><tr><th scope="col">Элемент</th><th scope="col">Нашли шаблоны</th><th scope="col">Нашла модель, обученная на измерениях</th><th scope="col">Её ложные ответы</th></tr></thead>
      <tbody>
        {detectionOrder.map((element, index) => {
          const { chemcam_logistic: trained, shipped_zero_shot: shipped } = cv.detection[element];
          return (
            <tr key={element} style={delay(index)}>
              <th scope="row" style={{ color: elementColor(element) }}>{element}</th>
              <td>{bar(shipped["builtin-nnls"].recall)} {percent(shipped["builtin-nnls"].recall)}</td>
              <td data-best>{bar(trained.recall)} {percent(trained.recall)}</td>
              <td>{Math.round(trained.false_positive_rate * trained.negatives)} из {trained.negatives}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const choiceOrder = ["Al2O3", "MgO", "SiO2", "CaO", "FeOT", "TiO2"] as const;
export function ChoiceScene() {
  return (
    <table className="show-strengths">
      <thead><tr><th scope="col">Оксид</th><th scope="col">Регрессия по линиям</th><th scope="col">PLS по всему спектру</th><th scope="col">Используется</th></tr></thead>
      <tbody>
        {choiceOrder.map((oxide, index) => {
          const { median, ridge_lines: lines, pls, paired_rmse_pls_minus_ridge: difference } = cv.assay[oxide];
          const proved = difference.ci95[1] < 0;
          const cell = (rmse: number) => <>{bar(rmse / median.rmse)} {percent(rmse / median.rmse)} <small>{one(rmse)} п.п.</small></>;
          return (
            <tr key={oxide} style={delay(index)}>
              <th scope="row">{oxideLabels[oxide].display}</th>
              <td data-best={!proved || undefined}>{cell(lines.rmse)}</td>
              <td data-best={proved || undefined}>{cell(pls.rmse)}</td>
              <td>{proved ? "PLS" : "по линиям: разница не доказана"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Main features the fitted model keeps, reports/chemcam_assay_v4/summary.json. */
const components: Partial<Record<CheckedOxide, number>> = { SiO2: 5, Al2O3: 13, MgO: 8 };
const compositionOrder: CheckedOxide[] = ["SiO2", "Al2O3", "MgO", "FeOT", "CaO", "TiO2"];
const guards: [IconName, string, string][] = [
  ["sliders", "Интервал 95%", "ширину задают ошибки на отдельной калибровочной части стандартов"],
  ["search", "Проверка сходства", "образец сравнивается с теми, на которых модель училась"],
  ["close", "Право не отвечать", "нет сигнала или образец незнакомый — оценки не будет"],
];
export function CompositionScene() {
  const spectrum = useQuery(sampleSpectrumQuery);
  const report = useQuery(assayReportQuery);
  const curve = useMemo(() => spectrum.data?.model.map((value, index) =>
    `${index && !spectrum.data.gap[index] ? "L" : "M"}${((index / spectrum.data.model.length) * 100).toFixed(2)},${(100 - value * 96).toFixed(1)}`).join(""), [spectrum.data]);
  return (
    <Ready query={report}>
      {({ predictions }) => {
        const answers = predictions.filter((row) => row.target === realSample.name).filter(isAnswered);
        return (
          <div className="show-composition">
            <figure>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={curve} /></svg>
              <figcaption>6 144 числа спектра</figcaption>
            </figure>
            <svg className="show-links" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
              {compositionOrder.map((oxide, index) => <path key={oxide} d={`M0,30C50,30 50,${index * 10 + 5} 100,${index * 10 + 5}`} data-method={components[oxide] ? "pls" : "lines"} />)}
            </svg>
            <ul aria-label="Путь от спектра к содержанию оксида">
              {compositionOrder.map((oxide, index) => {
                const row = answers.find((item) => item.oxide === oxide);
                const count = components[oxide];
                return (
                  <li key={oxide} style={delay(index, 140)}>
                    <strong>{oxideLabels[oxide].display}</strong>
                    <span className="show-method">
                      {count ? <><span className="show-nodes" aria-hidden="true">{Array.from({ length: count }, (_, node) => <i key={node} />)}</span>PLS, признаков: {count}</> : "регрессия по своим линиям"}
                    </span>
                    {row && <span className="show-answer"><b>{one(row.v4_value)}%</b> <small>от {one(row.v4_low)} до {one(row.v4_high)}</small></span>}
                  </li>
                );
              })}
            </ul>
            <ul className="show-guards">
              {guards.map(([icon, title, text], index) => <li key={title} style={delay(index + 6, 140)}><Icon name={icon} size={22} /><p><strong>{title}</strong> {text}</p></li>)}
            </ul>
          </div>
        );
      }}
    </Ready>
  );
}

const stages: [IconName, string, string][] = [
  ["file", "Записали условия", "Четыре условия успеха для каждого оксида"],
  ["settings", "Закрепили модель", "Контрольные суммы модели, кода и списка образцов"],
  ["download", "Скачали спектры", "71 файл, все контрольные суммы совпали"],
  ["check", "Посчитали один раз", "После этого ничего не меняли"],
];
const conditions: [string, string][] = [
  ["Модель отвечает", "хотя бы на половину образцов"],
  ["Ошибка не выросла", "не больше чем в полтора раза против разработки"],
  ["Лучше простого ответа", "чем «всегда одно и то же число»"],
  ["Интервалы не врут", "накрывают паспорт с обещанной частотой"],
];
export function PlanScene() {
  return (
    <div className="show-plan">
      <ol aria-label="Порядок проверки">
        {stages.map(([icon, title, text], index) => <li key={title} style={delay(index, 420)}><span><Icon name={icon} size={26} /></span><h2>{title}</h2><p>{text}</p></li>)}
      </ol>
      <ul aria-label="Условия успеха">
        {conditions.map(([title, text], index) => <li key={title} style={delay(index + 16)}><strong>{title}</strong> {text}</li>)}
      </ul>
    </div>
  );
}

const layers: [IconName, string, string, string][] = [
  ["grid", "Интерфейс", "Графики, 3D-сцены, отчёты", "React, TypeScript, WebGL"],
  ["layers", "Сервер", "Принимает файлы и проверяет их", "Python, FastAPI"],
  ["activity", "Расчёты", "Подготовка, модели, физика плазмы", "NumPy, SciPy, scikit-learn"],
  ["folder", "Хранилище", "Спектры, ответы и их происхождение", "Файлы на этом же компьютере"],
];
const qualities: [string, string][] = [
  ["1 000+", "автоматических тестов при каждом изменении"],
  ["1 команда", "запускает всё приложение"],
  ["0 запросов", "в интернет во время работы"],
];
export function ProgramScene() {
  return (
    <div className="show-program">
      <ol aria-label="Части приложения">
        {layers.map(([icon, title, text, tools], index) => <li key={title} style={delay(index, 260)}><Icon name={icon} size={32} /><h2>{title}</h2><p>{text}</p><small>{tools}</small></li>)}
      </ol>
      <ul>{qualities.map(([value, text], index) => <li key={value} style={delay(index + 10)}><strong>{value}</strong> {text}</li>)}</ul>
    </div>
  );
}

/** The open question survives a trip to the slide that answers it. */
export function QuestionsScene({ open, onOpen, onSlide }: { open: number; onOpen: (index: number) => void; onSlide: (index: number) => void }) {
  const slide = questions[open].slide;
  return (
    <div className="show-questions">
      <ul aria-label="Вопросы">
        {questions.map(({ question }, index) => (
          <li key={question}>
            <button type="button" aria-pressed={index === open} onClick={(event) => { if (event.detail) event.currentTarget.blur(); onOpen(index); }}>{question}</button>
          </li>
        ))}
      </ul>
      <section aria-live="polite"><div key={open}>
        <h2>{questions[open].question}</h2>
        {questions[open].answer.map((text) => <p key={text}>{text}</p>)}
        {slide && <button type="button" className="button button-secondary" onClick={() => onSlide(stepOf(...slide))}>Показать слайд: «{steps[stepOf(...slide)].title}»<Icon name="arrowRight" size={16} /></button>}
      </div></section>
      <nav aria-label="Открыть в приложении">
        <span>Показать вживую:</span>
        <Link to="/series">Реальный образец</Link>
        <Link to="/stress">Сломай модель</Link>
        <Link to="/heat">Нагрей плазму</Link>
        <Link to="/analysis">Анализ спектра</Link>
      </nav>
    </div>
  );
}
