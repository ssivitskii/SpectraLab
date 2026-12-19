import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { reducedMotion, stageAt, useSceneClock, type SceneDraw } from "./sceneClock";
import "./StagedScene.css";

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
  const { canvasRef, clock, stage, play } = useSceneClock(drawFrame, ends);

  const showStage = (index: number) => play(index ? ends[index - 1] : 0, ends[index]);

  // Plays once, when the scene is actually on screen and no step has been chosen yet.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      if (!reducedMotion() && !clock.current.started) play(0, sceneEnd);
    }, { threshold: 0.6 });
    seen.observe(canvas);
    return () => seen.disconnect();
  }, [canvasRef, clock, play, sceneEnd]);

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
