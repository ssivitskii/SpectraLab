import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { oxideLabels, type CheckedOxide } from "../lib/assayValidation";
import { presentationDataQuery } from "../lib/presentationData";
import { one } from "../lib/show";
import { bytes, scientific, type PresentationData, type SpectraPicture } from "../lib/spectraPicture";
import { wavelengthToRgb } from "../lib/spectralColor";
import { Icon, type IconName } from "./Icon";
import { elementColor } from "./peakExamples";
import { reducedMotion, type SceneDraw } from "./sceneClock";
import { Drawn, Ready } from "./ShowScenes";

const delay = (index: number, step = 110) => ({ "--delay": `${index * step}ms` }) as CSSProperties;

const path: [IconName, string, string][] = [
  ["flask", "Образец с паспортом", "Состав измерили заранее другими методами: рентгеном, масс-спектрометром или взяли из сертификата"],
  ["series", "Съёмка на стенде", "Лаборатория в Лос-Аламосе, прибор ChemCam, 50 выстрелов лазера с расстояния 1,6 м"],
  ["folder", "Открытый архив NASA", "Planetary Data System: файл спектра и его описание может скачать каждый"],
  ["check", "Проверка у нас", "Сверили контрольную сумму каждого файла и состав каждого образца с таблицей"],
];
const facts: [string, string][] = [
  ["198", "образцов: породы, руды, минералы и смеси"],
  ["51 день", "съёмок: 2013 год и 2017–2019 годы"],
  ["6 144", "числа в каждом выстреле, от 241 до 906 нм"],
  ["966 МБ", "исходных файлов"],
];
/** Where the measurements come from: from a stone in the laboratory to a checked file. */
export function SourceScene() {
  return (
    <div className="show-plan">
      <ol aria-label="Путь данных">
        {path.map(([icon, title, text], index) => <li key={title} style={delay(index, 420)}><span><Icon name={icon} size={26} /></span><h2>{title}</h2><p>{text}</p></li>)}
      </ol>
      <ul className="show-facts" aria-label="Данные в числах">
        {facts.map(([value, text], index) => <li key={value} style={delay(index + 16)}><strong>{value}</strong> {text}</li>)}
      </ul>
    </div>
  );
}

function curvePath(values: ArrayLike<number>, top: number, empty: (value: number) => boolean = () => false) {
  let pen = "M";
  let text = "";
  for (let i = 0; i < values.length; i++) {
    if (empty(values[i])) { pen = "M"; continue; }
    text += `${pen}${((i / (values.length - 1)) * 100).toFixed(2)},${(100 - (values[i] / top) * 96).toFixed(1)}`;
    pen = "L";
  }
  return text;
}

/** One pair the model learns from: the numbers of the file, the spectrum and the certificate. */
export function ExampleScene() {
  const data = useQuery(presentationDataQuery);
  return (
    <Ready query={data}>
      {({ example }) => {
        const composition = Object.entries(example.composition).sort(([, a], [, b]) => b - a) as [CheckedOxide, number][];
        return (
          <div className="show-example">
            <section style={delay(0)}>
              <h2>Файл прибора</h2>
              <table>
                <thead><tr><th scope="col">Длина волны, нм</th><th scope="col">Выстрел 1</th><th scope="col">Выстрел 2</th><th scope="col">… 50</th></tr></thead>
                <tbody>
                  <tr><td colSpan={4}>⋮</td></tr>
                  {example.file_rows.map(([nm, first, second]) => <tr key={nm}><th scope="row">{Number(nm).toFixed(3).replace(".", ",")}</th><td>{scientific(first)}</td><td>{scientific(second)}</td><td>…</td></tr>)}
                  <tr><td colSpan={4}>⋮</td></tr>
                </tbody>
              </table>
              <p>{example.file_row_count.toLocaleString("ru")} строки, по столбцу на каждый выстрел</p>
            </section>
            <section style={delay(5)}>
              <h2>Спектр из этого файла</h2>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`Спектр образца ${example.name}`}><path d={curvePath(bytes(example.curve), 255, (value) => value === 0)} /></svg>
              <p>Медиана принятых выстрелов с 6-го по 50-й, от 241 до 906 нм</p>
            </section>
            <section style={delay(10)}>
              <h2>Паспорт, правильный ответ</h2>
              <ul aria-label={`Паспортный состав ${example.name}, мас.%`}>
                {composition.map(([oxide, value]) => (
                  <li key={oxide}><strong>{oxideLabels[oxide].display}</strong><span aria-hidden="true"><i style={{ "--part": value / composition[0][1] } as CSSProperties} /></span>{value.toLocaleString("ru")}%</li>
                ))}
              </ul>
              <p>Доломит {example.name}. Остальное — в основном углекислый газ</p>
            </section>
          </div>
        );
      }}
    </Ready>
  );
}

/** Every row is a spectrum, the colour is the colour of its light; invisible light is grey. */
function rasterOf({ range_nm: [from, to], columns, rows }: SpectraPicture) {
  const values = bytes(rows);
  const height = values.length / columns;
  const canvas = document.createElement("canvas");
  canvas.width = columns;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(columns, height);
  for (let column = 0; column < columns; column++) {
    const color = wavelengthToRgb(from + ((column + 0.5) / columns) * (to - from));
    for (let row = 0; row < height; row++) {
      const at = row * columns + column;
      if (!values[at]) continue;
      const bright = (values[at] - 1) / 254;
      const white = Math.max(0, bright - 0.7) * 1.6;
      color.forEach((channel, part) => { image.data[at * 4 + part] = Math.min(255, (channel + (255 - channel) * white) * bright ** 1.25); });
      image.data[at * 4 + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

const SPECTRA_ENDS = [3.2];
const ticks = [300, 400, 500, 600, 700, 800, 900];
/** The rows come down one after another, as if the spectra were laid in a pile. */
function Pile({ picture, label }: { picture: SpectraPicture; label: string }) {
  const draw = useMemo<SceneDraw>(() => {
    const raster = rasterOf(picture);
    const [from, to] = picture.range_nm;
    return (context, width, height, time, font) => {
      const text = Math.min(20, Math.max(12, width / 42));
      const floor = height - text * 1.7;
      const share = 1 - (1 - Math.min(1, time / SPECTRA_ENDS[0])) ** 2;
      context.clearRect(0, 0, width, height);
      context.fillStyle = "rgba(228, 237, 241, .05)";
      context.fillRect(0, 0, width, floor);
      if (raster && share > 0) {
        const rows = Math.max(1, Math.round(raster.height * share));
        context.imageSmoothingEnabled = false;
        context.drawImage(raster, 0, 0, raster.width, rows, 0, 0, width, (floor * rows) / raster.height);
      }
      context.font = `${text}px ${font}`;
      context.fillStyle = "#a7b8c2";
      for (const nm of ticks) {
        if (nm < from || nm > to) continue;
        const x = ((nm - from) / (to - from)) * width;
        context.textAlign = x < text * 2 ? "left" : x > width - text * 2 ? "right" : "center";
        context.fillText(String(nm), x, height - text * 0.3);
      }
    };
  }, [picture]);
  return <Drawn draw={draw} ends={SPECTRA_ENDS} from={0} until={SPECTRA_ENDS[0]} label={label} />;
}

export function SpectraScene() {
  const data = useQuery(presentationDataQuery);
  return (
    <Ready query={data}>
      {({ computed, measured }) => (
        <div className="show-spectra">
          <section>
            <h2><strong>{computed.elements.length}</strong> расчётных спектров</h2>
            <p>144 состава из водорода, гелия, натрия, магния, кальция и железа, каждый с двумя вариантами помех</p>
            <Pile picture={computed} label={`${computed.elements.length} расчётных спектров, по строке на каждый`} />
          </section>
          <section>
            <h2><strong>{measured.names.length}</strong> измерений</h2>
            <p>Настоящие образцы. Чем ниже строка, тем больше в образце кальция: внизу его линии ярче</p>
            <Pile picture={measured} label={`${measured.names.length} измеренных спектров, по строке на каждый, снизу больше кальция`} />
          </section>
        </div>
      )}
    </Ready>
  );
}

const PAUSE = 620;
/** The features are added one by one up to the chosen number; the error curve then shows what would happen further. */
function Learning({ training: { truth, steps, chosen, folds } }: { training: PresentationData["training"] }) {
  const [shown, setShown] = useState(() => (reducedMotion() ? steps.length : 1));
  useEffect(() => {
    if (shown >= steps.length) return;
    const timer = window.setTimeout(() => setShown(shown + 1), shown === chosen ? PAUSE * 2.5 : shown > chosen ? PAUSE / 3 : PAUSE);
    return () => window.clearTimeout(timer);
  }, [chosen, shown, steps.length]);
  const step = steps[Math.min(shown, chosen) - 1];
  const top = Math.max(...truth) * 1.05;
  // Most of the samples hold little magnesium: a square root spreads them over the plot.
  const at = (value: number) => Math.sqrt(value / top) * 100;
  const highest = Math.max(...steps.flatMap((item) => [item.rmse_held_out, item.rmse_own])) * 1.05;
  const x = (count: number) => 4 + ((count - 1) / (steps.length - 1)) * 192;
  const y = (error: number) => 100 - (error / highest) * 96;
  const line = (key: "rmse_held_out" | "rmse_own") => steps.slice(0, shown).map((item, index) => `${index ? "L" : "M"}${x(item.components).toFixed(1)},${y(item[key]).toFixed(1)}`).join("");
  return (
    <div className="show-learning">
      <section>
        <h2>Ответ модели и паспорт, MgO</h2>
        <svg viewBox="0 0 100 100" role="img" aria-label={`Оценка MgO против паспорта для ${truth.length} образцов, признаков: ${step.components}`}>
          <line x1="0" y1="100" x2="100" y2="0" />
          {truth.map((value, index) => <circle key={index} cx={at(value)} r="1.7" cy="100" style={{ transform: `translateY(${-at(step.held_out[index])}px)` }} />)}
        </svg>
        <p className="show-axis" aria-hidden="true"><span>0</span><span>паспорт →</span><span>{Math.round(top)}%</span></p>
      </section>
      <section>
        <h2>Ошибка RMSE, процентные пункты</h2>
        <svg viewBox="0 0 200 100" role="img" aria-label={`Ошибка на незнакомых образцах меньше всего при ${chosen} признаках`}>
          {shown >= chosen && <line x1={x(chosen)} y1="0" x2={x(chosen)} y2="100" />}
          <path d={line("rmse_own")} data-own />
          <path d={line("rmse_held_out")} />
          {shown >= chosen && <><circle cx={x(chosen)} cy={y(steps[chosen - 1].rmse_held_out)} r="3" /><text x={x(chosen) + 9} y={y(steps[chosen - 1].rmse_held_out) - 5}>{one(steps[chosen - 1].rmse_held_out)}</text></>}
          {shown === steps.length && (["rmse_held_out", "rmse_own"] as const).map((key) => <text key={key} x={x(shown) - 5} y={y(steps[shown - 1][key]) - 5}>{one(steps[shown - 1][key])}</text>)}
        </svg>
        <p className="show-axis" aria-hidden="true"><span>1 признак</span><span>{steps.length} признаков</span></p>
        <p className="show-key"><span><i />незнакомые образцы</span><span><i data-own />знакомые образцы</span></p>
      </section>
      <dl>
        <Fact name="Образцов с известным MgO" value={String(truth.length)} />
        <Fact name="Признаков в модели" value={String(step.components)} />
        <Fact name="Ошибка на незнакомых" value={one(step.rmse_held_out)} />
        <p>Образцы делим на {folds} части. Каждую по очереди прячем, учим модель на остальных и спрашиваем про спрятанную.</p>
      </dl>
    </div>
  );
}
const Fact = ({ name, value }: { name: string; value: ReactNode }) => <div><dt>{name}</dt><dd>{value}</dd></div>;

export function LearningScene() {
  const data = useQuery(presentationDataQuery);
  return <Ready query={data}>{({ training }) => <Learning training={training} />}</Ready>;
}

/** How a computed spectrum is made, on one spectrum of the training part. */
export function ComputedScene() {
  const data = useQuery(presentationDataQuery);
  return (
    <Ready query={data}>
      {({ computed_example: { range_nm: [from, to], weights, lines, clean, noisy, snr_db: snr, fwhm_nm: width } }) => {
        const highest = Math.max(...lines.map(([, , height]) => Number(height)));
        const top = Math.max(...clean, ...noisy);
        const parts: [string, string, ReactNode][] = [
          ["Берём состав и линии", "Доли элементов случайные, места и яркость линий — из учебного справочника",
            lines.map(([element, nm, height]) => <line key={nm} x1={((Number(nm) - from) / (to - from)) * 100} x2={((Number(nm) - from) / (to - from)) * 100} y1="100" y2={100 - (Number(height) / highest) * 92} style={{ stroke: elementColor(String(element)) }} />)],
          ["Размываем, как прибор", `У настоящего прибора линия — не черта, а пик. Здесь его ширина ${one(width)} нм, бывает 0,2, 0,5 или 1 нм`, <path key="clean" d={curvePath(clean, top)} />],
          ["Добавляем шум", `Помехи случайные, у каждого спектра свои. Здесь сигнал/шум ${snr} дБ, бывает от 10 до 40 дБ`, <path key="noisy" d={curvePath(noisy.map((value) => Math.max(0, value)), top)} />],
        ];
        return (
          <div className="show-computed">
            {parts.map(([title, text, picture], index) => (
              <section key={title} style={delay(index, 900)}>
                <div><h2><span className="show-number" aria-hidden="true">{index + 1}</span>{title}</h2><p>{text}</p></div>
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={title}>{picture}</svg>
              </section>
            ))}
            <p>Правильный ответ известен точно: {Object.keys(weights).map((element, index) => <span key={element}>{index ? ", " : ""}<strong style={{ color: elementColor(element) }}>{element}</strong></span>)}. Длина волны от {from} до {to} нм</p>
          </div>
        );
      }}
    </Ready>
  );
}
