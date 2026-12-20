import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { Link } from "react-router-dom";
import { atomColors, LAND, type PlasmaParticles } from "../lib/plasmaData";
import { flightQuery, sampleShares } from "../lib/plasmaSample";
import { createFlight, FLIGHT_ENDS, type FlightScene } from "../lib/plasmaScene";
import { realSample } from "../lib/realSample";
import { ErrorNotice, Loading } from "./Feedback";
import { Icon, SpectrumMark } from "./Icon";
import "./PlasmaFlight.css";

const END = FLIGHT_ENDS[FLIGHT_ENDS.length - 1];
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
/** Still frames catch the calcium ion while its photon is flying away. */
const STILL_IDLE = 1.8;
const stageAt = (time: number) => Math.max(0, FLIGHT_ENDS.findIndex((end) => time <= end));

const steps = [
  { name: "Образец", text: `Крошечный участок образца ${realSample.name}, увеличенный до атомов. Доли цветов взяты из его паспортного состава.` },
  { name: "Атом", text: "Атом кальция: ядро и двадцать электронов на четырёх оболочках." },
  { name: "Удар", text: "Лазерный импульс длится несколько миллиардных долей секунды. Вещество испаряется и становится плазмой." },
  { name: "Свет", text: "В плазме кальций теряет один электрон. Оставшийся внешний электрон получает энергию, поднимается выше и, возвращаясь, отдаёт её фиолетовым светом, 393 нм." },
  { name: "Спектр", text: `Свет разложен по длинам волн. Это настоящее измерение ChemCam: 50 выстрелов по ${realSample.name}, каждый ряд — один выстрел.` },
];

/** Strong lines of elements the profile finds in this sample; wavelengths are the measured peaks. */
const lines = [{ element: "Mg", nm: 279.6 }, { element: "Ca", nm: 393.5 }, { element: "Na", nm: 589.2 }];
const ticks = [300, 400, 500, 600, 700, 800, 900];
/** With `step` the scene only draws: its stages and captions belong to the caller. */
export function Flight({ particles, onStage, step: shown, until, caption }: {
  particles: PlasmaParticles;
  onStage?: (stage: number) => void;
  step?: number;
  /** With `step`: the last stage played in one go. */
  until?: number;
  caption?: RefObject<HTMLElement | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const ownCaption = useRef<HTMLDivElement>(null);
  const captionRef = caption ?? ownCaption;
  const clock = useRef({ story: reducedMotion() ? END : 0, until: END as number, idle: STILL_IDLE, yaw: 0, pitch: 0 });
  const redraw = useRef(() => {});
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [stage, setStage] = useState(() => stageAt(clock.current.story));
  const [failed, setFailed] = useState<Error | null>(null);

  useEffect(() => onStage?.(stage), [stage, onStage]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: FlightScene | null = null;
    try {
      scene = createFlight(canvas, particles);
    } catch (error) {
      setFailed(error as Error);
      return;
    }
    if (!scene) {
      setFailed(new Error("Браузер не дал доступ к 3D-графике. Включите аппаратное ускорение или откройте схему «Как получают спектр»."));
      return;
    }
    const flight = scene;
    const still = reducedMotion();
    let ratio = Math.min(2, window.devicePixelRatio || 1);
    let frame = 0;
    let last = 0;
    let slow = 0;
    const fit = () => flight.resize(Math.max(1, Math.round(canvas.clientWidth * ratio)), Math.max(1, Math.round(canvas.clientHeight * ratio)));
    const draw = () => {
      const state = clock.current;
      flight.render(state);
      const shown = Math.min(1, Math.max(0, (state.story - 25.6) / 1.6));
      labelsRef.current?.style.setProperty("opacity", String(shown));
      for (const label of labelsRef.current?.children ?? []) {
        const { nm, kind } = (label as HTMLElement).dataset;
        const tick = kind === "tick";
        const at = tick
          ? flight.project([particles.x(Number(nm)), LAND.base - 0.1, LAND.halfDepth + 0.12])
          : flight.project([particles.x(Number(nm)), particles.top(Number(nm)) + 0.1, -LAND.halfDepth]);
        (label as HTMLElement).style.transform = `translate(${at.x * canvas.clientWidth}px, ${at.y * canvas.clientHeight}px) translate(-50%, -50%)`;
        // The caption stands at the lower left; a number under it would be unreadable.
        const { right = 0, top = 0 } = captionRef.current?.getBoundingClientRect() ?? {};
        const covered = at.x * canvas.clientWidth < right + 24 && at.y * canvas.clientHeight > top - 12;
        // The talk keeps its progress bar along the whole lower edge.
        (label as HTMLElement).style.visibility = tick && (covered || (caption && at.y > 0.91)) ? "hidden" : "";
      }
    };
    const tick = (now: number) => {
      const passed = last ? (now - last) / 1000 : 0;
      last = now;
      // A slow card first loses pixels, then particles; the story keeps its pace.
      slow = passed > 0.03 && passed < 0.5 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 45) {
        slow = 0;
        if (ratio > 1) { ratio = Math.max(1, ratio - 0.5); fit(); } else flight.setDetail(0.5);
      }
      const state = clock.current;
      const step = Math.min(0.1, passed);
      state.idle += step;
      state.story = Math.min(state.until, state.story + step);
      setStage(stageAt(state.story));
      draw();
      frame = requestAnimationFrame(tick);
    };
    redraw.current = () => { setStage(stageAt(clock.current.story)); if (still) draw(); };
    fit();
    draw();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { fit(); draw(); });
    resize?.observe(canvas);
    const lost = (event: Event) => {
      event.preventDefault();
      cancelAnimationFrame(frame);
      setFailed(new Error("Видеокарта остановила 3D-сцену. Закройте её и откройте снова."));
    };
    canvas.addEventListener("webglcontextlost", lost);
    if (!still) frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      redraw.current = () => {};
      flight.dispose();
    };
  }, [particles, captionRef, caption]);

  const play = useCallback((index: number, until = index) => {
    const state = clock.current;
    state.until = FLIGHT_ENDS[until];
    state.story = reducedMotion() ? state.until : index ? FLIGHT_ENDS[index - 1] + 0.001 : 0;
    state.yaw = state.pitch = 0;
    redraw.current();
  }, []);

  const driven = shown !== undefined;
  useEffect(() => { if (shown !== undefined) play(shown, until ?? shown); }, [play, shown, until]);

  // Presentation remotes send PageUp and PageDown.
  useEffect(() => {
    if (driven) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const move = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[event.key];
      if (!move) return;
      event.preventDefault();
      play(Math.min(steps.length - 1, Math.max(0, stageAt(clock.current.story) + move)));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [driven, play]);

  const onPointerMove = (event: PointerEvent) => {
    if (!drag.current) return;
    const state = clock.current;
    state.yaw -= (event.clientX - drag.current.x) * 0.005;
    state.pitch = Math.min(1, Math.max(-0.7, state.pitch + (event.clientY - drag.current.y) * 0.004));
    drag.current = { x: event.clientX, y: event.clientY };
    redraw.current();
  };

  if (failed) return <div className="flight-message"><ErrorNotice error={failed} /></div>;
  return (
    <>
      <canvas ref={canvasRef} role="img" aria-label={`Трёхмерная сцена: ${steps[stage].name}. ${steps[stage].text}`}
        onPointerDown={(event) => { drag.current = { x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture?.(event.pointerId); }}
        onPointerMove={onPointerMove} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />
      <div className="flight-labels" ref={labelsRef} aria-hidden="true">
        {ticks.map((nm) => <span key={nm} data-nm={nm} data-kind="tick">{nm === 900 ? "900 нм" : nm}</span>)}
        {lines.map(({ element, nm }) => <strong key={element} data-nm={nm} data-kind="line">{element}</strong>)}
      </div>
      {!driven && <div className="flight-story">
        <div className="flight-caption" ref={ownCaption} aria-live="polite">
          <div key={stage}>
          <h2>{steps[stage].name}</h2>
          <p>{steps[stage].text}</p>
          {stage === 0 && (
            <ul className="flight-legend">
              {sampleShares.map(({ element, share }) => (
                <li key={element}><i style={{ background: atomColors[element] }} />{element} {share < 0.01 ? "<1" : Math.round(share * 100)}%</li>
              ))}
            </ul>
          )}
          {stage === steps.length - 1 && <Link className="button" to="/series">Открыть разбор серий<Icon name="arrowRight" size={16} /></Link>}
          </div>
        </div>
        <ol className="flight-steps">
          {steps.map((step, index) => (
            <li key={step.name}>
              <button type="button" aria-current={index === stage ? "step" : undefined} onClick={() => play(index)}>{step.name}</button>
            </li>
          ))}
          <li><button type="button" onClick={() => play(0, steps.length - 1)}>Сначала</button></li>
        </ol>
        <p className="flight-note">
          {stage === steps.length - 1
            ? "Высота — квадратный корень из интенсивности, краевой выброс около 241 нм скрыт. Путь каждой частицы условный."
            : "Художественная сцена: размеры, орбиты и движение условные. Доли элементов посчитаны по шести оксидам паспорта."}
        </p>
      </div>}
    </>
  );
}

/** Full-screen opening for a talk: the sample, the laser, the plasma and the real spectrum in one 3D shot. */
export default function PlasmaFlight({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState(0);
  const particles = useQuery(flightQuery);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    // Leaving the full screen with Esc also leaves the scene.
    let entered = false;
    const onChange = () => {
      if (document.fullscreenElement) entered = true;
      else if (entered) onClose();
    };
    document.addEventListener("fullscreenchange", onChange);
    // Browsers refuse full screen for a <dialog> itself, so its content asks for it.
    // Without permission the scene simply fills the window.
    void screenRef.current?.requestFullscreen?.().catch(() => {});
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      const returnFocus = () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true }); };
      // The page behind accepts focus only after the full screen is gone.
      if (document.fullscreenElement) void document.exitFullscreen().then(returnFocus, returnFocus);
      dialog.close();
      returnFocus();
    };
  }, [onClose]);

  return (
    <dialog ref={ref} className="plasma-flight" aria-label="Полёт в плазму" data-stage={stage}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }}>
      <div className="flight-screen" ref={screenRef}>
      <header className="flight-bar">
        <span className="flight-brand"><SpectrumMark />SpectraLab</span>
        <button type="button" onClick={onClose}><Icon name="close" size={17} />Закрыть<kbd aria-hidden="true">Esc</kbd></button>
      </header>
      {particles.isPending && <div className="flight-message"><Loading>Собираем образец из атомов…</Loading></div>}
      {particles.error && <div className="flight-message"><ErrorNotice error={particles.error} /></div>}
      {particles.data && <Flight particles={particles.data} onStage={setStage} />}
      </div>
    </dialog>
  );
}
