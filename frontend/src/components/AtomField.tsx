import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { wavelengthToCss } from "../lib/spectralColor";
import { demoLines } from "../lib/demoLines";

const COUNT = 130;

/** Drifting atoms behind the start screen. Each glows in the colour of a line of H, Na or Fe. */
export function AtomField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const colors = demoLines.filter(({ element }) => ["H", "Na", "Fe"].includes(element)).map(({ nm }) => wavelengthToCss(nm));
    // One soft sprite per colour is far cheaper than a gradient per particle.
    const sprites = colors.map((color) => {
      const sprite = document.createElement("canvas");
      sprite.width = sprite.height = 64;
      const brush = sprite.getContext("2d")!;
      const glow = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
      glow.addColorStop(0, "#fff");
      glow.addColorStop(0.12, color);
      glow.addColorStop(0.35, color.replace(")", " / .28)"));
      glow.addColorStop(1, "transparent");
      brush.fillStyle = glow;
      brush.fillRect(0, 0, 64, 64);
      return sprite;
    });
    const atoms = Array.from({ length: COUNT }, (_, i) => ({
      x: Math.random(), y: Math.random(), depth: 0.2 + 0.8 * Math.random() ** 2, phase: Math.random() * 7,
      sprite: sprites[i % sprites.length], color: colors[i % colors.length], orbits: i % 9 === 0 ? 1 + (i % 2) : 0,
    }));
    const pointer = { x: 0, y: 0, atX: 0, atY: 0 };
    let frame = 0;
    const draw = (now: number) => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const [width, height] = [canvas.clientWidth, canvas.clientHeight];
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.globalCompositeOperation = "lighter";
      pointer.atX += (pointer.x - pointer.atX) * 0.04;
      pointer.atY += (pointer.y - pointer.atY) * 0.04;
      const time = now / 1000;
      for (const atom of atoms) {
        const wrap = (value: number, size: number) => (((value % size) + size) % size) - 60;
        const x = wrap(atom.x * (width + 120) + time * 9 * atom.depth + 14 * Math.sin(time * 0.3 + atom.phase) - pointer.atX * 46 * atom.depth, width + 120);
        const y = wrap(atom.y * (height + 120) - time * 6 * atom.depth + 12 * Math.cos(time * 0.25 + atom.phase) - pointer.atY * 46 * atom.depth, height + 120);
        const size = 5 + 22 * atom.depth;
        context.globalAlpha = (0.22 + 0.5 * atom.depth) * (0.75 + 0.25 * Math.sin(time * 1.4 + atom.phase));
        context.drawImage(atom.sprite, x - size / 2, y - size / 2, size, size);
        for (let orbit = 0; orbit < atom.orbits; orbit++) {
          const [a, b] = [13 + 17 * atom.depth + orbit * 9, 5 + 6 * atom.depth + orbit * 3];
          const tilt = atom.phase + orbit * 1.1;
          context.globalAlpha = 0.2 * atom.depth + 0.06;
          context.strokeStyle = atom.color;
          context.lineWidth = 1;
          context.beginPath();
          context.ellipse(x, y, a, b, tilt, 0, 2 * Math.PI);
          context.stroke();
          const turn = time * (1.3 - orbit * 0.4) + atom.phase;
          const [ex, ey] = [a * Math.cos(turn), b * Math.sin(turn)];
          context.globalAlpha = 0.35 + 0.5 * atom.depth;
          context.fillStyle = "#dff6f8";
          context.beginPath();
          context.arc(x + ex * Math.cos(tilt) - ey * Math.sin(tilt), y + ex * Math.sin(tilt) + ey * Math.cos(tilt), 1 + atom.depth, 0, 2 * Math.PI);
          context.fill();
        }
      }
      if (!still) frame = requestAnimationFrame(draw);
    };
    const move = (event: PointerEvent) => {
      pointer.x = event.clientX / window.innerWidth - 0.5;
      pointer.y = event.clientY / window.innerHeight - 0.5;
    };
    draw(0);
    const redraw = () => draw(0);
    if (still) window.addEventListener("resize", redraw);
    else window.addEventListener("pointermove", move, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", redraw);
      window.removeEventListener("pointermove", move);
    };
  }, []);
  // In the body: an animated ancestor would turn "fixed" into "relative to the page section".
  return createPortal(<canvas ref={ref} className="atom-field" aria-hidden="true" />, document.body);
}
