import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import "./StagedScene.css";

export type SceneDraw = (context: CanvasRenderingContext2D, width: number, height: number, time: number, font: string) => void;

const stageAt = (time: number, ends: readonly number[]) => {
  const index = ends.findIndex((end) => time <= end);
  return index < 0 ? ends.length - 1 : index;
};

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/**
 * A drawn scene told in steps: it plays once when it comes into view, every step can be replayed
 * and stops when finished, and on the full screen a presentation remote turns the steps.
 * `draw` and `ends` (seconds) must be stable between renders.
 */
export function StagedScene({ id, title, label, ends, draw: drawFrame, steps, note, className = "" }: {
  id?: string;
  title: string;
  label: string;
  ends: readonly number[];
  draw: SceneDraw;
  steps: { name: string; text: ReactNode }[];
  note: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  const sceneEnd = ends[ends.length - 1];
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clock = useRef({ time: reducedMotion() ? sceneEnd : 0, until: 0, last: 0, frame: 0, started: false });
  const [stage, setStage] = useState(() => stageAt(clock.current.time, ends));

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !canvas.clientWidth) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawFrame(context, canvas.clientWidth, canvas.clientHeight, clock.current.time, getComputedStyle(canvas).fontFamily);
  }, [drawFrame]);

  const play = useCallback((from: number, until: number) => {
    const state = clock.current;
    state.started = true;
    cancelAnimationFrame(state.frame);
    if (reducedMotion()) {
      state.time = until;
      setStage(stageAt(until, ends));
      draw();
      return;
    }
    Object.assign(state, { time: from, until, last: performance.now() });
    const step = (now: number) => {
      // A background tab pauses frames; the cap keeps the scene from jumping when it returns.
      state.time = Math.min(state.until, state.time + Math.min(0.05, Math.max(0, now - state.last) / 1000));
      state.last = now;
      setStage(stageAt(state.time, ends));
      draw();
      if (state.time < state.until) state.frame = requestAnimationFrame(step);
    };
    // Just past the boundary, so the chosen step is marked at once.
    state.time = from + 0.001;
    state.frame = requestAnimationFrame(step);
  }, [draw, ends]);

  const showStage = (index: number) => play(index ? ends[index - 1] : 0, ends[index]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const state = clock.current;
    draw();
    const stop = () => cancelAnimationFrame(state.frame);
    if (!canvas || typeof ResizeObserver === "undefined" || typeof IntersectionObserver === "undefined") return stop;
    const resize = new ResizeObserver(draw);
    resize.observe(canvas);
    // Plays once, when the scene is actually on screen and no step has been chosen yet.
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      if (!reducedMotion() && !state.started) play(0, sceneEnd);
    }, { threshold: 0.6 });
    seen.observe(canvas);
    return () => {
      resize.disconnect();
      seen.disconnect();
      stop();
    };
  }, [draw, play, sceneEnd]);

  // Presentation remotes send PageUp and PageDown. The clock is read directly, so quick presses all count.
  const onKeyDown = (event: KeyboardEvent) => {
    const move = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[event.key];
    // Outside full screen these two keep scrolling the page.
    if (!move || (event.key.startsWith("Page") && !document.fullscreenElement)) return;
    event.preventDefault();
    showStage(Math.min(ends.length - 1, Math.max(0, stageAt(clock.current.time, ends) + move)));
  };

  const openFullscreen = async () => {
    await rootRef.current?.requestFullscreen();
    rootRef.current?.focus();
    showStage(0);
  };

  return (
    <section ref={rootRef} id={id} className={`staged-scene ${className}`} aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
      <header className="staged-scene-heading">
        <h2 id={titleId}>{title}</h2>
        <div className="cluster">
          <button type="button" className="pill" onClick={() => play(0, sceneEnd)}>Показать с начала</button>
          {document.fullscreenEnabled && <button type="button" className="pill staged-scene-expand" onClick={() => void openFullscreen()}>На весь экран</button>}
        </div>
      </header>
      <canvas ref={canvasRef} role="img" aria-label={label} />
      <ol className="staged-scene-steps">
        {steps.map((item, index) => (
          <li key={item.name}>
            <button type="button" aria-current={index === stage ? "step" : undefined} onClick={() => showStage(index)}>
              <strong>{index + 1}. {item.name}</strong>
              <span>{item.text}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="staged-scene-note">
        {note} Шаги переключаются нажатием или стрелками.
      </p>
    </section>
  );
}
