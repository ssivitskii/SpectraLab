import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StressResponse } from "../api/client";
import { ErrorNotice, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { elementNames } from "../elementNames";
import { contestants, holdsUpTo, noises, samples, shifts, TRAINED_NOISE, verdict, type StressMap } from "../lib/stress";
import { loadStressMap } from "../lib/stressMap";
import { wavelengthToCss } from "../lib/spectralColor";
import "./Stress.css";

const STEP_MS = 900;
const nm = (value: number) => value.toLocaleString("ru", { minimumFractionDigits: 1 });
const decibels = (snr: number) => `${snr < 0 ? "−" : ""}${Math.abs(snr)} дБ`;
const command = (id: string) => id.startsWith("line-") ? id.replace("line-logistic", "line-model") : "demo";
const isSame = (a: string[], b: string[]) => a.join() === b.join();
const position = (value: string | null, count: number) => {
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 && index < count ? index : 0;
};

const readPlace = (params: URLSearchParams) => ({
  sample: position(params.get("sample"), samples.length),
  shift: position(params.get("shift"), shifts.length),
  noise: position(params.get("noise"), noises.length),
});
type Place = ReturnType<typeof readPlace>;

const stressQuery = (elements: string[], shift: number, snr: number | null) => ({
  queryKey: ["stress", elements, shift, snr],
  queryFn: ({ signal }: { signal: AbortSignal }) => api.stress(elements, shift, snr, { signal }),
  staleTime: Infinity,
});

export function Stress() {
  const [params, setParams] = useSearchParams();
  // The address follows the sliders: it is updated with a delay, and quick key presses would be lost in it.
  const [place, setPlace] = useState(() => readPlace(params));
  const { shift: shiftIndex, noise: noiseIndex } = place;
  const sample = samples[place.sample];
  const { snr } = noises[noiseIndex];
  const [playing, setPlaying] = useState(false);
  const client = useQueryClient();

  // A link or the Back button opens another address; our own updates replace the current one.
  const { key } = useLocation();
  const navigation = useNavigationType();
  const [seenKey, setSeenKey] = useState(key);
  if (key !== seenKey) {
    setSeenKey(key);
    if (navigation !== "REPLACE") { setPlace(readPlace(params)); setPlaying(false); }
  }

  const set = (change: Partial<Place>) => {
    const next = { ...place, ...change };
    setPlace(next);
    setParams(Object.entries(next).flatMap(([name, value]): [string, string][] => value ? [[name, String(value)]] : []),
      { replace: true, preventScrollReset: true });
  };
  const choose = (change: Partial<Place>) => { setPlaying(false); set(change); };

  const answer = useQuery({ ...stressQuery(sample, shifts[shiftIndex], snr), placeholderData: keepPreviousData });
  const map = useQuery<StressMap>({
    queryKey: ["stressMap"],
    queryFn: ({ signal }) => loadStressMap(signal),
    staleTime: Infinity,
  });

  // The neighbours on the shift slider are loaded ahead, so that dragging it is smooth.
  const settled = answer.isSuccess && !answer.isPlaceholderData;
  useEffect(() => {
    if (!settled) return;
    for (const step of [1, 2, -1]) {
      const shift = shifts[shiftIndex + step];
      if (shift !== undefined) void client.prefetchQuery(stressQuery(sample, shift, snr));
    }
  }, [client, settled, sample, shiftIndex, snr]);

  const last = shiftIndex === shifts.length - 1;
  useEffect(() => {
    if (!playing || !settled) return;
    const timer = window.setTimeout(() => last ? setPlaying(false) : set({ shift: shiftIndex + 1 }), STEP_MS);
    return () => window.clearTimeout(timer);
  });

  const data = answer.data;
  const running = playing && !answer.isError;
  const correct = data?.answers.filter((item) => isSame([...item.detected].sort(), [...data.elements].sort())).length;

  return (
    <div className="stress-page" data-waiting={answer.isPlaceholderData || undefined}>
      <header className="page-title">
        <div>
          <h1>Сломай модель</h1>
          <p>Портите спектр и смотрите, какая модель ошибётся первой. Настоящий состав известен заранее.</p>
        </div>
        <p className="stress-score" role="status">
          {data && <><strong>{correct}<span> из {data.answers.length}</span></strong> назвали состав верно</>}
        </p>
      </header>

      <div className="stress-layout">
        <section className="panel stress-controls" aria-label="Чем портим спектр">
          <div className="stress-samples" role="group" aria-label="Что в образце">
            <span className="stress-label">Что в образце</span>
            {samples.map((item, index) => (
              <button key={item.join()} type="button" aria-pressed={item === sample} title={item.map((element) => elementNames[element]).join(", ")}
                onClick={() => choose({ sample: index })}>{item.join(" · ")}</button>
            ))}
          </div>

          <label className="stress-slider">
            <span>Сдвиг шкалы <b>{nm(shifts[shiftIndex])} нм</b></span>
            <input type="range" min={0} max={shifts.length - 1} step={1} value={shiftIndex} aria-label="Сдвиг шкалы"
              aria-valuetext={`${nm(shifts[shiftIndex])} нм`} onChange={(event) => choose({ shift: Number(event.target.value) })} />
            <small>Прибор сбился, пики уехали с мест.</small>
          </label>
          <label className="stress-slider">
            <span>Шум <b>{noises[noiseIndex].name}</b></span>
            <input type="range" min={0} max={noises.length - 1} step={1} value={noiseIndex} aria-label="Шум"
              aria-valuetext={noises[noiseIndex].name} onChange={(event) => choose({ noise: Number(event.target.value) })} />
            <small>{snr === null ? "Помех нет." : `Сигнал/шум ${decibels(snr)}.`}{noiseIndex > TRAINED_NOISE && " Такого шума не было при обучении."}</small>
          </label>

          <div className="stress-actions">
            <button className="primary" type="button" onClick={() => {
              if (running) { setPlaying(false); return; }
              if (last) set({ shift: 0 });
              setPlaying(true);
            }}>
              <Icon name={running ? "close" : "play"} size={17} />{running ? "Остановить" : "Ломать сдвигом"}
            </button>
            <button type="button" disabled={!shiftIndex && !noiseIndex} onClick={() => choose({ shift: 0, noise: 0 })}>Починить</button>
          </div>
        </section>

        <div className="stress-stage" aria-busy={answer.isFetching}>
          {answer.error && <div><ErrorNotice error={answer.error} /><button type="button" onClick={() => void answer.refetch()}>Повторить</button></div>}
          {answer.isPending && <Loading />}
          {data && <Signal data={data} />}
        </div>
      </div>

      <ErrorNotice error={map.error} />
      {data && <Models data={data} map={map.data} onPick={choose} />}

      <section className="panel stress-notes">
        <h2>Что здесь проверяется</h2>
        <p>Плитки под ответами — карта прочности. Каждая клетка — {map.data?.spectra_per_cell ?? 205} искусственных спектров: все сочетания одного, двух и трёх элементов в равных долях ({map.data?.mixtures ?? 41} смесь), по {map.data?.noise_seeds.length ?? 5} случайных вариантов каждой. Чем ярче клетка, тем чаще модель называла состав полностью верно. «Держит сдвиг» значит верно не меньше чем в 95% случаев. Клетку можно нажать.</p>
        <p>«Шаблоны» обучения не требуют. Остальные модели готовили на наборах из 144 составов: на 86 учили, по остальным подбирали пороги и проверяли. Сдвига в этих наборах почти не было, шум — не сильнее «заметного». Исключение — «Поиск слабых следов»: этой модели показывали слабые примеси, фон и сдвиги до 0,5 нм.</p>
        <p>Это проверка на устойчивость к двум помехам, а не точность на настоящих образцах: спектры сделаны тем же генератором, что и обучающие, и почти все эти сочетания элементов модели уже видели. <Link to="/methods#assay-check">Проверка на реальных измерениях ChemCam</Link> описана отдельно.</p>
      </section>
    </div>
  );
}

const line = (x: number[], y: number[]) => x.map((value, index) => `${index ? "L" : "M"}${value.toFixed(2)} ${y[index].toFixed(2)}`).join("");

/** Whole spectrum on top, and a magnifier on the brightest line of every element below. */
function Signal({ data }: { data: StressResponse }) {
  const { overview, lenses } = data;
  const top = Math.max(1.1, ...overview.high);
  const bottom = Math.min(0, ...overview.low);
  const [from, to] = [overview.wavelength_nm[0], overview.wavelength_nm.at(-1)!];
  const x = (value: number) => ((value - from) / (to - from)) * 1000;
  const y = (value: number) => 100 - ((value - bottom) / (top - bottom)) * 96;
  const columns = overview.wavelength_nm.map(x);
  return (
    <section className="panel stress-signal" aria-label="Испорченный спектр">
      <svg className="stress-overview" viewBox="0 0 1000 100" preserveAspectRatio="none" role="img"
        aria-label={`Спектр смеси ${data.elements.join(", ")} от ${Math.round(from)} до ${Math.round(to)} нм`}>
        {lenses.map((lens) => <rect key={lens.element} className="stress-place" x={x(lens.line_nm) - 6} width={12} y={0} height={100} />)}
        <path d={line([...columns, ...[...columns].reverse()], [...overview.high.map(y), ...overview.low.map(y).reverse()]) + "Z"} />
      </svg>
      <div className="stress-axis" aria-hidden="true"><span>{Math.round(from)} нм</span><span>{Math.round(to)} нм</span></div>
      <div className="stress-lenses">
        {lenses.map((lens) => {
          const half = (lens.wavelength_nm.at(-1)! - lens.wavelength_nm[0]) / 2;
          const high = Math.max(1, ...lens.intensity) * 1.06;
          const low = Math.min(0, ...lens.intensity);
          const at = (value: number) => ((value - lens.wavelength_nm[0]) / (2 * half)) * 100;
          const up = (value: number) => 100 - ((value - low) / (high - low)) * 100;
          // Violet and blue are too dark on graphite as they are.
          const color = `color-mix(in srgb, ${wavelengthToCss(lens.line_nm)} 72%, white)`;
          const curve = line(lens.wavelength_nm.map(at), lens.intensity.map(up));
          return (
            <figure key={lens.element}>
              <figcaption><strong>{lens.element}</strong> {elementNames[lens.element]}<span>{lens.line_nm.toLocaleString("ru", { maximumFractionDigits: 1 })} нм</span></figcaption>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img"
                aria-label={`Линия ${lens.element}: пик сдвинут на ${nm(data.shift_nm)} нм от места в справочнике`}>
                {data.shift_nm > 0 && <rect className="stress-gap" x={at(lens.line_nm)} width={at(lens.line_nm + data.shift_nm) - at(lens.line_nm)} y={0} height={100} />}
                <path d={`${curve}L100 ${up(low)}L0 ${up(low)}Z`} fill={color} fillOpacity={0.22} />
                <path className="stress-curve" d={curve} stroke={color} />
                {lens.reference_nm.map((value) => <line key={value} className="stress-reference" x1={at(value)} x2={at(value)} y1={0} y2={100} />)}
              </svg>
            </figure>
          );
        })}
      </div>
      <p className="stress-caption"><span className="stress-reference-key" aria-hidden="true" /> Пунктир — где линия должна быть по справочнику. Высота отсчитывается от самого высокого пика без помех.</p>
    </section>
  );
}

function Models({ data, map, onPick }: {
  data: StressResponse;
  map?: StressMap;
  onPick: (place: { shift: number; noise: number }) => void;
}) {
  // The place of the shown answer, not of the sliders: they run ahead while the next answer is loading.
  const shiftIndex = shifts.indexOf(data.shift_nm);
  const noiseIndex = noises.findIndex(({ snr }) => snr === data.snr_db);
  const known = Object.keys(contestants);
  const ids = [...known, ...data.answers.map((item) => item.model_id).filter((id) => !known.includes(id))];
  return (
    <ul className="stress-models" aria-label="Ответы моделей">
      {ids.map((id) => {
        const own = data.answers.find((item) => item.model_id === id);
        const sameTraining = !own || own.training_split === map?.training_splits[id];
        return (
          <ModelCard key={id} id={id} truth={data.elements} found={own?.detected}>
            {map?.models[id] && (sameTraining ? <Strength id={id} map={map} shiftIndex={shiftIndex} noiseIndex={noiseIndex} onPick={onPick} />
              : <p className="stress-other">Карты прочности нет: она посчитана для модели, обученной на другом наборе. Обновить модель: <code>make {command(id)}</code></p>)}
          </ModelCard>
        );
      })}
    </ul>
  );
}

function ModelCard({ id, truth, found, children }: { id: string; truth: string[]; found?: string[]; children: React.ReactNode }) {
  const { missed, extra } = verdict(truth, found ?? truth);
  const broken = Boolean(missed.length || extra.length);
  const card = useRef<HTMLLIElement>(null);
  const before = useRef(broken);
  useEffect(() => {
    // Only the moment of breaking shakes, not every later step of the slider.
    if (broken && !before.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      card.current?.animate?.(
        [0, -5, 4, -3, 2, 0].map((offset) => ({ transform: `translateX(${offset}px)` })), { duration: 320, easing: "ease-out" });
    before.current = broken;
  }, [broken]);
  return (
    <li ref={card} className="panel stress-model" data-state={!found ? "absent" : broken ? "broken" : "right"}>
      <header>
        <h2>{contestants[id]?.name ?? id}</h2>
        <span className="stress-verdict">
          {found && <Icon name={broken ? "close" : "check"} size={15} />}
          {!found ? "Не установлена" : broken ? "Ошиблась" : "Верно"}
        </span>
      </header>
      {found ? (
        <p className="stress-chips">
          {truth.map((element) => missed.includes(element)
            ? <span key={element} className="stress-missed" title="Есть в образце, но модель не заметила"><s>{element}</s><span className="sr-only"> пропущен</span></span>
            : <span key={element} className="stress-found">{element}</span>)}
          {extra.map((element) => <span key={element} className="stress-extra" title="Модель увидела то, чего нет">+{element}<span className="sr-only"> лишний</span></span>)}
        </p>
      ) : <p className="stress-why">Команда установки: <code>make {command(id)}</code></p>}
      {children}
      {contestants[id] && <p className="stress-why">{contestants[id].why} <code>{id}</code></p>}
    </li>
  );
}

/** Shift to the right, noise downwards; the same axes as the two sliders. */
function Strength({ id, map, shiftIndex, noiseIndex, onPick }: {
  id: string; map: StressMap; shiftIndex: number; noiseIndex: number; onPick: (place: { shift: number; noise: number }) => void;
}) {
  const share = (row: number, column: number) => map.models[id].exact[row][column] / map.spectra_per_cell;
  const now = Math.round(100 * share(noiseIndex, shiftIndex));
  const limit = holdsUpTo(map, id, noiseIndex);
  return (
    <div className="stress-strength">
      <svg viewBox={`0 0 ${shifts.length} ${noises.length}`} preserveAspectRatio="none" role="img"
        aria-label={`Карта прочности: сейчас ${now}% спектров распознано полностью верно`}>
        {map.snr_db.flatMap((snr, row) => map.shifts_nm.map((shift, column) => (
          <rect key={`${row}-${column}`} x={column + 0.04} y={row + 0.06} width={0.92} height={0.88}
            style={{ fillOpacity: 0.07 + 0.93 * share(row, column) }} onClick={() => onPick({ shift: column, noise: row })}>
            <title>{`Сдвиг ${nm(shift)} нм, шум ${noises[row].name}${snr === null ? "" : ` (${decibels(snr)})`}: верно ${Math.round(100 * share(row, column))}%`}</title>
          </rect>
        )))}
        <rect className="stress-here" x={shiftIndex} y={noiseIndex} width={1} height={1} />
      </svg>
      <div className="stress-axis" aria-hidden="true"><span>шум ↓</span><span>сдвиг →</span></div>
      <p><strong>{now}%</strong> верных ответов</p>
      <p>{limit === null ? "При таком шуме ненадёжна и без сдвига." : limit === 0 ? "При таком шуме держится только без сдвига." : limit === 1 ? "При таком шуме держит любой сдвиг до 1 нм." : `При таком шуме держит сдвиг до ${nm(limit)} нм.`}</p>
    </div>
  );
}
