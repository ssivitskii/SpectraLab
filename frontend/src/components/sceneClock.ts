import { useCallback, useEffect, useRef, useState } from "react";

export type SceneDraw = (context: CanvasRenderingContext2D, width: number, height: number, time: number, font: string) => void;

export const stageAt = (time: number, ends: readonly number[]) => {
  const index = ends.findIndex((end) => time <= end);
  return index < 0 ? ends.length - 1 : index;
};

export const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/**
 * Canvas and clock of a drawn scene: `play` runs it between two moments and stops there.
 * `draw` and `ends` (seconds) must be stable between renders.
 */
export function useSceneClock(drawFrame: SceneDraw, ends: readonly number[]) {
  const sceneEnd = ends[ends.length - 1];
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

  useEffect(() => {
    const canvas = canvasRef.current;
    const state = clock.current;
    draw();
    const resize = canvas && typeof ResizeObserver !== "undefined" ? new ResizeObserver(draw) : null;
    if (canvas) resize?.observe(canvas);
    return () => {
      resize?.disconnect();
      cancelAnimationFrame(state.frame);
    };
  }, [draw]);

  return { canvasRef, clock, stage, play };
}
