import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { PlasmaHeating } from "../api/client";
import { Brightest, Lost, Spectrum } from "../pages/Heating";
import { ModelCard, Signal } from "../pages/Stress";
import { assayReportQuery, isAnswered, type AnsweredRow } from "../lib/assayReport";
import { checkedOxides, oxideLabels, type CheckedOxide } from "../lib/assayValidation";
import { assemblyEnds, drawAssembly } from "../lib/assemblyScene";
import { drawLibsScene, STAGE_ENDS } from "../lib/libsScene";
import { heatingQuery, kelvins, plasmaAt } from "../lib/heating";
import { flightQuery } from "../lib/plasmaSample";
import { realSample } from "../lib/realSample";
import { one } from "../lib/show";
import { assemblyQuery, mapQuery, mixture, places, strong, temperatures } from "../lib/showQueries";
import { contestants, holdsUpTo, noises, shifts } from "../lib/stress";
import { stressQuery } from "../lib/stressQuery";
import { AtomField } from "./AtomField";
import { ErrorNotice, Loading } from "./Feedback";
import { PlasmaCloud } from "./PlasmaCloud";
import { Flight } from "./PlasmaFlight";
import { reducedMotion, useSceneClock, type SceneDraw } from "./sceneClock";
import { SpectralHero } from "./SpectralHero";

/** A failed request spoils one scene, never the talk: the remote keeps turning the steps. */
export function Ready<T>({ query, children }: { query: UseQueryResult<T, Error>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data);
  if (query.isPending) return <div className="show-message"><Loading>Готовим сцену…</Loading></div>;
  return (
    <div className="show-message">
      <ErrorNotice error={query.error} />
      <button type="button" onClick={() => void query.refetch()}>Повторить</button>
    </div>
  );
}

export function TitleScene() {
  return <><AtomField /><div className="show-title"><SpectralHero /></div></>;
}

export function FlightScene({ from, at, caption }: { from: number; at: number; caption: RefObject<HTMLElement | null> }) {
  const particles = useQuery(flightQuery);
  return <Ready query={particles}>{(data) => <div className="plasma-flight"><Flight particles={data} step={from} until={at} caption={caption} /></div>}</Ready>;
}

export function Drawn({ draw, ends, from, until, label }: { draw: SceneDraw; ends: readonly number[]; from: number; until: number; label: string }) {
  const { canvasRef, play } = useSceneClock(draw, ends);
  useEffect(() => play(from, until), [play, from, until]);
  return <canvas ref={canvasRef} className="show-canvas" role="img" aria-label={label} />;
}

/** The pulse and the plasma were just seen in 3D, so the scheme starts from the grating. */
export function LinesScene({ from, at }: { from: number; at: number }) {
  return <Drawn draw={drawLibsScene} ends={STAGE_ENDS} from={STAGE_ENDS[from + 1]} until={STAGE_ENDS[at + 2]}
    label="Схема: решётка раскладывает свет плазмы на линии водорода, натрия и железа" />;
}

export function HeatingScene({ from, at }: { from: number; at: number }) {
  const series = useQuery(heatingQuery);
  return <Ready query={series}>{(data) => <Heated data={data} from={temperatures[from]} goal={temperatures[at]} />}</Ready>;
}

/** A press of the remote sends the gas to the next temperature; a press back cools it. */
function Heated({ data, from, goal }: { data: PlasmaHeating; from: number; goal: number }) {
  const [kelvin, setKelvin] = useState(() => (reducedMotion() ? goal : from));
  useEffect(() => {
    if (reducedMotion()) return setKelvin(goal);
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const move = Math.min(0.05, Math.max(0, now - last) / 1000) * 900;
      last = now;
      setKelvin((value) => (value < goal ? Math.min(goal, value + move) : Math.max(goal, value - move)));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [goal]);
  const { frame, color, glow, lost, brightest } = useMemo(() => plasmaAt(data, kelvin), [data, kelvin]);
  return (
    <div className="show-heat">
      <div>
        <p><strong>{kelvins(kelvin)}</strong> <span><Lost count={lost} /></span></p>
        <PlasmaCloud elements={data.elements} ionized={frame.ionized} kelvin={kelvin} color={color} glow={glow} />
      </div>
      <div>
        <p><Brightest line={brightest} /></p>
        <Spectrum data={data} frame={frame} />
      </div>
    </div>
  );
}

export function AssemblyScene({ from, at }: { from: number; at: number }) {
  const assembly = useQuery(assemblyQuery);
  const draw = useCallback<SceneDraw>((...frame) => { if (assembly.data) drawAssembly(assembly.data, ...frame); }, [assembly.data]);
  const found = assembly.data?.components.filter((component) => component.detected).length ?? 0;
  const ends = useMemo(() => assemblyEnds(found), [found]);
  // The templates are added in one go: a press of the remote for each would slow the talk down.
  // Stops: the bare spectrum, the templates, the part left unexplained.
  const moments = [0, ends[0], ends[found], ends[found + 1]];
  return (
    <Ready query={assembly}>
      {({ components, fit_quality: quality }) => (
        <Drawn draw={draw} ends={ends} from={moments[from]} until={moments[at + 1]}
          label={`Сборка спектра из шаблонов: ${components.filter(({ detected }) => detected).map(({ element }) => element).join(", ")}. Совпадение ${Math.round(quality * 100)}%.`} />
      )}
    </Ready>
  );
}

/** Estimates of the published one-shot check; `at` 1 puts the certified values next to them. */
export function SampleScene({ at }: { at: number }) {
  const report = useQuery(assayReportQuery);
  return (
    <Ready query={report}>
      {({ predictions }) => {
        const rows = predictions.filter((row) => row.target === realSample.name).filter(isAnswered).sort((a, b) => b.truth - a.truth);
        const inside = rows.filter((row) => row.truth >= row.v4_low && row.truth <= row.v4_high).length;
        return (
          <div className="show-sample" data-opened={at === 1 || undefined}>
            <ul aria-label={`Состав образца ${realSample.name}, мас.%`}>
              {rows.map((row, index) => (
                <li key={row.oxide} style={{ "--low": row.v4_low, "--high": row.v4_high, "--value": row.v4_value, "--truth": row.truth, "--delay": `${index * 110}ms` } as CSSProperties}>
                  <strong>{oxideLabels[row.oxide].display}</strong>
                  <span className="show-track" aria-hidden="true"><i /><b />{at === 1 && <em />}</span>
                  <span className="show-estimate"><small>оценка</small> {one(row.v4_value)}%</span>
                  <span className="show-passport">{at === 1 && <><small>паспорт</small> {one(row.truth)}%</>}</span>
                </li>
              ))}
            </ul>
            <p className="show-scale" aria-hidden="true">{[0, 20, 40, 60, 80].map((tick) => <span key={tick} style={{ "--value": tick } as CSSProperties}>{tick}{tick === 80 ? " мас.%" : ""}</span>)}</p>
            <p className="show-result" role="status">{at === 1 && <>Паспорт попал в интервал: <strong>{inside} из {rows.length}</strong></>}</p>
          </div>
        );
      }}
    </Ready>
  );
}

export function StressScene({ at }: { at: number }) {
  return at < places.length ? <Breaking goal={places[at]} /> : <Strengths />;
}

function Breaking({ goal }: { goal: (typeof places)[number] }) {
  const client = useQueryClient();
  const [place, setPlace] = useState(() => (reducedMotion() ? goal : places[0]));
  const { shift, noise } = place;
  const query = useQuery(stressQuery(mixture, shifts[shift], noises[noise].snr));
  const arrived = shift === goal.shift && noise === goal.noise;
  useEffect(() => {
    if (arrived || query.isPending) return;
    // Damage grows step by step, a repair is instant.
    const step = (now: number, until: number) => (now < until ? now + 1 : until);
    const next = reducedMotion() ? goal : { shift: step(shift, goal.shift), noise: step(noise, goal.noise) };
    let current = true;
    const timer = window.setTimeout(() => {
      // The next answer comes first, so the picture never blinks on the way.
      void client.prefetchQuery(stressQuery(mixture, shifts[next.shift], noises[next.noise].snr)).then(() => { if (current) setPlace(next); });
    }, 240);
    return () => { current = false; window.clearTimeout(timer); };
  }, [arrived, client, goal, noise, query.isPending, shift]);

  return (
    <Ready query={query}>
      {(data) => {
        const right = data.answers.filter(({ detected }) => [...detected].sort().join() === [...data.elements].sort().join()).length;
        const ids = Object.keys(contestants);
        return (
          <div className="show-stress">
            <p className="stress-score" role="status" aria-busy={!arrived}>
              <strong>{right}<span> из {data.answers.length}</span></strong> назвали состав верно
              <small>Сдвиг {one(data.shift_nm)} нм, шум: {noises[noise].name}</small>
            </p>
            <Signal data={data} />
            <ul className="stress-models" aria-label="Ответы моделей">
              {ids.map((id) => <ModelCard key={id} id={id} truth={data.elements} found={data.answers.find((item) => item.model_id === id)?.detected} />)}
            </ul>
          </div>
        );
      }}
    </Ready>
  );
}

function Strengths() {
  const map = useQuery(mapQuery);
  return (
    <Ready query={map}>
      {(data) => (
        <table className="show-strengths">
          <thead><tr><th scope="col">Модель</th><th scope="col">Держит сдвиг без шума</th><th scope="col">Верно при шуме {strong.snr} дБ без сдвига</th></tr></thead>
          <tbody>
            {Object.entries(contestants).map(([id, { name }], index) => {
              const limit = holdsUpTo(data, id, 0) ?? 0;
              const share = data.models[id].exact[data.snr_db.indexOf(strong.snr)][0] / data.spectra_per_cell;
              return (
                <tr key={id} data-best={id === "line-logistic" || undefined} style={{ "--delay": `${index * 90}ms` } as CSSProperties}>
                  <th scope="row">{name}</th>
                  <td><span style={{ "--part": limit } as CSSProperties}><i /></span> до {one(limit)} нм</td>
                  <td><span style={{ "--part": share } as CSSProperties}><i /></span> {Math.round(share * 100)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Ready>
  );
}

const oxideOrder: CheckedOxide[] = ["Al2O3", "MgO", "FeOT", "CaO", "SiO2", "TiO2"];
const limits = [
  ["Другой прибор", "Все настоящие измерения сделаны на одном стенде ChemCam. Перенос на другой прибор не проверен."],
  ["Кремний и титан", "Оценки SiO₂ и TiO₂ разовую проверку не прошли."],
  ["Железо и магний", "Надёжность их обнаружения нужно подтвердить на независимых контрольных образцах."],
  ["Сравнение моделей", "Оно сделано на искусственных спектрах и говорит об устойчивости к помехам, а не о точности на породах."],
];

export function LimitsScene() {
  return <ul className="show-limits">{limits.map(([title, text], index) => <li key={title} style={{ "--delay": `${index * 120}ms` } as CSSProperties}><h2>{title}</h2><p>{text}</p></li>)}</ul>;
}

export function CheckScene() {
  const report = useQuery(assayReportQuery);
  return (
    <Ready query={report}>
      {({ predictions }) => (
        <ul className="show-checks" aria-label="Оценка модели против паспорта, мас.%">
          {oxideOrder.map((oxide) => <Scatter key={oxide} oxide={oxide} rows={predictions.filter((row) => row.oxide === oxide).filter(isAnswered)} />)}
        </ul>
      )}
    </Ready>
  );
}

/** One standard is one point; on the diagonal the estimate equals the certificate. */
function Scatter({ oxide, rows }: { oxide: CheckedOxide; rows: AnsweredRow[] }) {
  const { verdict, v4 } = checkedOxides[oxide];
  const { display } = oxideLabels[oxide];
  const top = Math.max(...rows.flatMap((row) => [row.truth, row.v4_value])) * 1.05;
  const at = (value: number) => (value / top) * 100;
  return (
    <li data-state={verdict.confirmed ? "right" : "broken"}>
      <h2>{display}</h2>
      <p className="stress-verdict">{verdict.confirmed ? "Подтверждён" : "Не подтверждён"}</p>
      <svg viewBox="0 0 100 100" role="img" aria-label={`${display}: ${rows.length} стандартов, средняя ошибка ${one(v4.mae)} п.п.`}>
        <line x1="0" y1="100" x2="100" y2="0" />
        {rows.map((row, index) => <circle key={row.target + index} cx={at(row.truth)} cy={100 - at(row.v4_value)} r="2.1" style={{ animationDelay: `${index * 9}ms` }} />)}
      </svg>
      <p className="show-axis" aria-hidden="true"><span>0</span><span>паспорт</span><span>{Math.round(top)}%</span></p>
      <p>Ответы <strong>{v4.answered} из {v4.eligible}</strong></p>
      <p>Ошибка в среднем <strong>{one(v4.mae)} п.п.</strong></p>
    </li>
  );
}
