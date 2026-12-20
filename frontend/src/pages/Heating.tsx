import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, type PlasmaHeating } from "../api/client";
import { ErrorNotice, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { PlasmaCloud } from "../components/PlasmaCloud";
import { elementColor } from "../components/peakExamples";
import { reducedMotion } from "../components/sceneClock";
import { elementNames } from "../elementNames";
import { ATOMS, bestAt, brightestLine, frameAt, glowColor, lostOf, particle, type HeatingFrame } from "../lib/heating";
import { spectralStops, wavelengthToCss } from "../lib/spectralColor";
import "./Heating.css";

const KELVIN_PER_SECOND = 700;
const kelvins = (value: number) => `${Math.round(value).toLocaleString("ru")}\u00a0K`;
const nm = (value: number) => `${Math.round(value)} нм`;
// Violet and blue are too dark on graphite as they are.
const lineColor = (value: number) => `color-mix(in srgb, ${wavelengthToCss(value)} 68%, white)`;
const times = (value: number) => {
  const number = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  const last = number % 10;
  const few = !Number.isInteger(number) || (last > 1 && last < 5 && Math.floor(number / 10) !== 1);
  return `${number.toLocaleString("ru")} ${few ? "раза" : "раз"}`;
};

export function Heating() {
  const series = useQuery({
    queryKey: ["plasmaHeating"],
    queryFn: ({ signal }) => api.plasmaHeating({ signal }),
    staleTime: Infinity,
  });
  return (
    <div className="heat-page">
      <header className="page-title">
        <div>
          <h1>Нагрей плазму</h1>
          <p>Лазер превращает образец в горячий газ. Меняйте его температуру и смотрите, какие линии гаснут, а какие разгораются. Это расчёт, а не измерение.</p>
        </div>
      </header>
      <ErrorNotice error={series.error} />
      {series.error && <button type="button" onClick={() => void series.refetch()}>Повторить</button>}
      {series.isPending && <Loading />}
      {series.data && <Furnace data={series.data} />}
    </div>
  );
}

function Furnace({ data }: { data: PlasmaHeating }) {
  const { temperatures_k: steps, elements } = data;
  const [coldest, hottest] = [steps[0], steps[steps.length - 1]];
  const [kelvin, setKelvin] = useState(coldest);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    if (reducedMotion()) {
      const timer = window.setInterval(() => setKelvin((value) => Math.min(hottest, value + 1000)), 1000);
      return () => window.clearInterval(timer);
    }
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      // A background tab pauses frames; the cap keeps the temperature from jumping when it returns.
      const passed = Math.min(0.05, Math.max(0, now - last) / 1000);
      last = now;
      setKelvin((value) => Math.min(hottest, value + passed * KELVIN_PER_SECOND));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, hottest]);
  const atEnd = kelvin >= hottest;
  if (playing && atEnd) setPlaying(false);

  const frame = useMemo(() => frameAt(data, kelvin), [data, kelvin]);
  const color = useMemo(() => glowColor(data.wavelength_nm, frame.spectrum), [data, frame]);
  const perKind = ATOMS / elements.length;
  const lost = frame.ionized.reduce((sum, share) => sum + lostOf(share, perKind), 0);
  const brightest = data.lines[brightestLine(data, frame.spectrum)];
  const choose = (value: number) => { setPlaying(false); setKelvin(value); };

  return <>
    <section className="panel heat-controls" aria-label="Температура плазмы">
      <button className="primary" type="button" onClick={() => {
        if (!playing && atEnd) setKelvin(coldest);
        setPlaying(!playing);
      }}>
        <Icon name={playing ? "close" : "flame"} size={17} />{playing ? "Остановить" : "Нагреть"}
      </button>
      <strong className="heat-kelvin">{kelvins(kelvin)}</strong>
      <div className="heat-slider">
        <input type="range" min={coldest} max={hottest} step={50} value={kelvin} aria-label="Температура"
          aria-valuetext={kelvins(kelvin)} onChange={(event) => choose(Number(event.target.value))} />
        <div aria-hidden="true"><span>{kelvins(coldest)}</span><span>{kelvins(hottest)}</span></div>
      </div>
    </section>

    <div className="heat-stage">
      <section className="panel heat-cloud" aria-label="Атомы в плазме">
        <h2><b data-testid="heat-lost">{lost}</b> из {ATOMS} атомов {lost % 10 === 1 && lost !== 11 ? "потерял" : "потеряли"} электрон</h2>
        <PlasmaCloud elements={elements} ionized={frame.ionized} kelvin={kelvin} color={color}
          glow={Math.log(frame.brightness) / Math.log(data.brightness[data.brightness.length - 1])} />
        <ul className="heat-shares" aria-label="Доля атомов без электрона">
          {elements.map((element, index) => (
            <li key={element}><i style={{ background: elementColor(element) }} />{elementNames[element]} <b>{Math.round(100 * frame.ionized[index])}%</b></li>
          ))}
        </ul>
      </section>
      <section className="panel heat-spectrum" aria-label="Спектр при этой температуре">
        <h2>Ярче всего светит {brightest.ion_stage > 1 ? "ион" : "атом"} {particle(brightest)}, {nm(brightest.wavelength_nm)}</h2>
        <Spectrum data={data} frame={frame} />
        <p className="heat-caption">Высота — корень из яркости, иначе слабых линий не видно. Самый высокий пик всегда достаёт до верха. {frame.brightness > 1.05
          ? `Света в этом диапазоне в ${times(frame.brightness)} больше, чем при ${kelvins(coldest)}.` : "Нагревайте: света станет больше."}</p>
      </section>
    </div>

    <section className="panel heat-lines">
      <div>
        <h2>Когда какая линия ярче</h2>
        <Curves data={data} kelvin={kelvin} />
      </div>
      <ul aria-label="Линии">
        {data.lines.map((line, index) => {
          const best = bestAt(data, index);
          return (
            <li key={particle(line)}>
              <button type="button" onClick={() => choose(best.kelvin)} aria-label={`${particle(line)}, ${nm(line.wavelength_nm)}: поставить ${kelvins(best.kelvin)}`}>
                <span className="heat-line-name"><b>{particle(line)}</b> {nm(line.wavelength_nm)}</span>
                <span className="heat-line-now"><span style={{ width: `${100 * frame.lines[index]}%`, background: lineColor(line.wavelength_nm) }} /></span>
                <small>{best.atEnd ? "чем горячее, тем ярче" : `ярче всего при ${kelvins(best.kelvin)}`}</small>
              </button>
            </li>
          );
        })}
      </ul>
    </section>

    <section className="panel heat-notes">
      <h2>Почему так происходит</h2>
      <p>От нагрева атомы чаще получают энергию и светят сильнее. Но в более горячем газе удары выбивают из атома электрон. Атом становится ионом (знак «⁺») и светит уже на других длинах волн. Поэтому линия атома сначала разгорается, потом гаснет. Первым начинает терять электроны натрий, он держит их слабее всех, последним — железо.</p>
      <p>Отсюда главная трудность метода: высота пика зависит и от количества элемента, и от температуры. Здесь состав всё время один и тот же, а спектр меняется до неузнаваемости. Как температуру оценивают по настоящему спектру, показывает диагностика плазмы в разделе <Link to="/analysis">«Анализ спектра»</Link>.</p>
      <p>Доли ионов и яркость линий посчитаны по формулам Саха и Больцмана, данные об атомах — из базы NIST. Упрощения: атомов четырёх элементов поровну, их число не меняется, температура везде одинакова, газ в тепловом равновесии, его слой очень тонкий (1 мкм), чтобы меньше поглощать собственный свет. Поэтому температуры, при которых линии ярче всего, верны только для этого примера: в другом по плотности или толщине газе они сдвигаются на тысячи градусов. Движение атомов в облаке условное, цвет свечения приблизительный. Выше {kelvins(hottest)} не показываем: там кальций начинает терять второй электрон, а таких ионов в расчёте нет.</p>
    </section>
  </>;
}

const outline = (points: [number, number][]) => points.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

function Spectrum({ data, frame }: { data: PlasmaHeating; frame: HeatingFrame }) {
  const axis = data.wavelength_nm;
  const [from, to] = [axis[0], axis[axis.length - 1]];
  const x = (value: number) => (1000 * (value - from)) / (to - from);
  const curve = outline(axis.map((value, index) => [x(value), 198 - 194 * Math.sqrt(frame.spectrum[index])]));
  return (
    <div className="heat-plot">
      <div className="heat-marks" aria-hidden="true">
        {data.lines.map((line) => <span key={particle(line)} style={{ left: `${x(line.wavelength_nm) / 10}%` }}>{particle(line)}</span>)}
      </div>
      <svg viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-label={`Расчётный спектр от ${nm(from)} до ${nm(to)}`}>
        <defs>
          <linearGradient id="heat-light">
            {spectralStops(from, to, 40).map(({ offset, color }) => <stop key={offset} offset={offset} stopColor={color} />)}
          </linearGradient>
        </defs>
        {data.lines.map((line) => <line key={particle(line)} x1={x(line.wavelength_nm)} x2={x(line.wavelength_nm)} y1={0} y2={200} />)}
        <path d={`${curve}L1000 200L0 200Z`} fill="url(#heat-light)" fillOpacity={0.55} />
        <path className="heat-curve" d={curve} stroke="url(#heat-light)" />
      </svg>
      <div className="heat-axis" aria-hidden="true">{[from, 480, 580, 680, to].map((value) => <span key={value}>{nm(value)}</span>)}</div>
    </div>
  );
}

/** Every line against its own best moment, so that weak and strong lines can be compared in time. */
function Curves({ data, kelvin }: { data: PlasmaHeating; kelvin: number }) {
  const steps = data.temperatures_k;
  const [from, to] = [steps[0], steps[steps.length - 1]];
  const x = (value: number) => (1000 * (value - from)) / (to - from);
  return (
    <div className="heat-plot">
      <svg viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-label="Яркость пяти линий при разной температуре">
        {data.lines.map((line) => (
          <path key={particle(line)} className="heat-curve" stroke={lineColor(line.wavelength_nm)} strokeDasharray={line.ion_stage > 1 ? "7 5" : undefined}
            d={outline(steps.map((value, index) => [x(value), 196 - 190 * line.brightness[index]]))} />
        ))}
        <line className="heat-now" x1={x(kelvin)} x2={x(kelvin)} y1={0} y2={200} />
      </svg>
      <div className="heat-axis" aria-hidden="true">{[from, (from + to) / 2, to].map((value) => <span key={value}>{kelvins(value)}</span>)}</div>
      <p className="heat-caption">Каждая линия сравнивается со своим самым ярким моментом. Пунктир — линия иона.</p>
    </div>
  );
}
