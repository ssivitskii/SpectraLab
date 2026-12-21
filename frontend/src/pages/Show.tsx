import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Icon, SpectrumMark } from "../components/Icon";
import { ChoiceScene, CompositionScene, EngineScene, ModelsScene, PlanScene, ProgramScene, QuestionsScene, ShotsScene, SplitScene, TasksScene, TrainingScene, TransferScene, UnknownScene, WindowScene } from "../components/DefenceScenes";
import { ComputedScene, ExampleScene, LearningScene, SourceScene, SpectraScene } from "../components/DataScenes";
import { AssemblyScene, CheckScene, FlightScene, HeatingScene, LimitsScene, LinesScene, SampleScene, StressScene, TitleScene } from "../components/ShowScenes";
import { assayReportQuery } from "../lib/assayReport";
import { heatingQuery } from "../lib/heating";
import { sampleShares, flightQuery } from "../lib/plasmaSample";
import { atomColors } from "../lib/plasmaData";
import { presentationDataQuery } from "../lib/presentationData";
import { sampleSpectrumQuery } from "../lib/sampleSpectrum";
import { chapters, chapterStart, cover, stepFromAddress, stepOf, steps, talkLength, type ShowStep } from "../lib/show";
import { assemblyQuery, mapQuery, stressPreload } from "../lib/showQueries";
import "./Show.css";

const PATH = "/show";
const questionsAt = stepOf("questions");
/** The talk and the reserve are turned apart: a remote pressed once more after the questions stays there. */
const bounds = (index: number) => (index < talkLength ? [0, talkLength - 1] : [talkLength, steps.length - 1]);

type Questions = { open: number; onOpen: (index: number) => void; onSlide: (index: number) => void };

function picture({ scene, from, at }: ShowStep, caption: RefObject<HTMLDivElement | null>, asked: Questions) {
  switch (scene) {
    case "title": return <TitleScene />;
    case "unknown": return <UnknownScene />;
    case "goal": return <TasksScene />;
    case "flight": return <FlightScene from={from} at={at} caption={caption} />;
    case "lines": return <LinesScene from={from} at={at} />;
    case "heating": return <HeatingScene from={from} at={at} />;
    case "source": return <SourceScene />;
    case "example": return <ExampleScene />;
    case "spectra": return <SpectraScene />;
    case "split": return <SplitScene />;
    case "computed": return <ComputedScene />;
    case "shots": return <ShotsScene at={at} />;
    case "models": return <ModelsScene />;
    case "engine": return <EngineScene />;
    case "learning": return <LearningScene />;
    case "training": return <TrainingScene />;
    case "assembly": return <AssemblyScene from={from} at={at} />;
    case "window": return <WindowScene />;
    case "stress": return <StressScene at={at} />;
    case "transfer": return <TransferScene />;
    case "choice": return <ChoiceScene />;
    case "composition": return <CompositionScene />;
    case "sample": return <SampleScene at={at} />;
    case "plan": return <PlanScene />;
    case "check": return <CheckScene />;
    case "program": return <ProgramScene />;
    case "results": return <TasksScene done />;
    case "limits": return <LimitsScene />;
    case "questions": return <QuestionsScene {...asked} />;
  }
}

/** The whole project told on one screen. A presentation remote turns the steps, and the words are enough to read it alone. */
export default function Show() {
  const [params, setParams] = useSearchParams();
  // Quick presses must all count, and the address follows with a delay.
  const [index, setIndex] = useState(() => stepFromAddress(params.get("step")));
  const [full, setFull] = useState(() => Boolean(document.fullscreenElement));
  const leftFullAt = useRef(-Infinity);
  const caption = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const client = useQueryClient();
  const step = steps[index];

  const [open, setOpen] = useState(0);
  const [asked, setAsked] = useState(false);
  const [first, last] = bounds(index);

  const go = useCallback((move: number) => setIndex((now) => {
    const [low, high] = bounds(now);
    return Math.min(high, Math.max(low, now + move));
  }), []);
  const back = useCallback(() => { setAsked(false); setIndex(questionsAt); }, []);
  const questions = useMemo(() => ({ open, onOpen: setOpen, onSlide: (to: number) => { setAsked(true); setIndex(to); } }), [open]);
  const close = useCallback(() => void navigate("/analysis"), [navigate]);

  useEffect(() => { document.title = "Презентация проекта · SpectraLab"; }, []);
  // A reload in the middle of the talk must come back to the same step.
  useEffect(() => { setParams({ step: String(index + 1) }, { replace: true }); }, [index, setParams]);

  // Everything is loaded while the first words are said, one request after another, and kept until the page is closed:
  // by default an answer nobody looks at is dropped after five minutes, in the middle of the talk.
  useEffect(() => {
    let wanted = true;
    void (async () => {
      const queue = [sampleSpectrumQuery, flightQuery, presentationDataQuery, heatingQuery, assayReportQuery, mapQuery, assemblyQuery, ...stressPreload] as Parameters<typeof client.prefetchQuery>[0][];
      for (const query of queue) if (wanted) await client.prefetchQuery({ ...query, gcTime: Infinity });
    })();
    return () => { wanted = false; };
  }, [client]);

  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) leftFullAt.current = performance.now();
      setFull(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      // Another page was opened; a remount of this one keeps the full screen.
      if (document.fullscreenElement && !window.location.pathname.endsWith(PATH)) void document.exitFullscreen();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") {
        if (event.repeat) return;
        // The first Esc leaves the full screen, the talk stays; some browsers also report that press here.
        if (document.fullscreenElement) void document.exitFullscreen();
        else if (performance.now() - leftFullAt.current > 400) close();
        return;
      }
      const onControl = event.target instanceof Element && event.target.closest("button, a");
      const move = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1, Home: -steps.length, End: steps.length, " ": onControl ? 0 : 1 }[event.key];
      if (!move) return;
      event.preventDefault();
      if (!event.repeat) go(move);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [close, go]);

  // A button clicked with the mouse must not catch the next press of the space bar.
  const onMouse = (action: () => void) => (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail) event.currentTarget.blur();
    action();
  };

  return (
    <main className="show" data-scene={step.scene}>
      <header className="show-bar">
        <span className="show-brand"><SpectrumMark />SpectraLab</span>
        <span className="show-controls">
          {(step.extra || (asked && index !== questionsAt)) && <button type="button" onClick={onMouse(back)}><Icon name="arrowRight" size={17} className="icon-back" />К вопросам</button>}
          {!full && document.fullscreenEnabled && (
            <button type="button" onClick={onMouse(() => void document.documentElement.requestFullscreen().catch(() => {}))}>
              <Icon name="projector" size={17} />На весь экран
            </button>
          )}
          <button type="button" onClick={close}><Icon name="close" size={17} />Закрыть</button>
        </span>
      </header>

      <div className="show-scene" key={step.scene}>{picture(step, caption, questions)}</div>

      <div className="show-caption" aria-live="polite">
        <div key={index} ref={caption}>
          <h1>{step.title}</h1>
          <p>{step.text}</p>
          {step.scene === "title" && cover.length > 0 && <p className="show-cover">{cover.map((line) => <span key={line}>{line}</span>)}</p>}
          {step.scene === "flight" && step.from === 0 && (
            <ul className="flight-legend">
              {sampleShares.map(({ element, share }) => (
                <li key={element}><i style={{ background: atomColors[element] }} />{element} {share < 0.01 ? "<1" : Math.round(share * 100)}%</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <footer className="show-footer">
        <p className="show-kind">{step.kind}</p>
        <nav aria-label="Части презентации">
          <ol>
            {chapters.map((name, chapter) => {
              const start = chapterStart(chapter);
              const count = steps.filter((item) => item.chapter === chapter).length;
              const done = Math.min(1, Math.max(0, (index - start + 1) / count));
              return (
                <li key={name} style={{ flexGrow: 3 + count }} data-extra={steps[start].extra || undefined}>
                  <button type="button" aria-current={chapter === step.chapter ? "step" : undefined} onClick={onMouse(() => setIndex(start))}>
                    <span>{name}</span><i aria-hidden="true"><b style={{ transform: `scaleX(${done})` }} /></i>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="show-turn">
          <button type="button" aria-label="Предыдущий шаг" disabled={index === first} onClick={onMouse(() => go(-1))}><Icon name="arrowRight" size={18} /></button>
          {step.extra
            ? <span aria-label={`Запасной слайд ${index - talkLength + 1} из ${steps.length - talkLength}`}>Запас {index - talkLength + 1} / {steps.length - talkLength}</span>
            : <span aria-label={`Шаг ${index + 1} из ${talkLength}`}>{index + 1} / {talkLength}</span>}
          <button type="button" aria-label="Следующий шаг" disabled={index === last} onClick={onMouse(() => go(1))}><Icon name="arrowRight" size={18} /></button>
        </div>
      </footer>
    </main>
  );
}
