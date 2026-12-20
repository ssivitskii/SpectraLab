import { useEffect, useRef } from "react";
import { ATOMS, lostOf } from "../lib/heating";
import { elementColor } from "./peakExamples";
import { reducedMotion } from "./sceneClock";

type Cloud = { elements: string[]; ionized: number[]; kelvin: number; color: [number, number, number]; glow: number };

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Even places inside a circle of radius one; which element stands where is shuffled once. */
function placeAtoms(kinds: number) {
  const order = Array.from({ length: ATOMS }, (_, i) => i);
  let seed = 7;
  for (let i = ATOMS - 1; i > 0; i--) {
    seed = (seed * 16807) % 2147483647;
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order.map((number, i) => {
    const radius = Math.sqrt((i + 0.5) / ATOMS);
    return {
      kind: number % kinds, turn: Math.floor(number / kinds),
      x: radius * Math.cos(i * GOLDEN), y: radius * Math.sin(i * GOLDEN), phase: (number * 2.4) % 7,
      free: 0,
    };
  });
}

/** A hundred atoms of the mixture. How many have lost an electron is calculated; the movement is schematic. */
export function PlasmaCloud({ elements, ionized, kelvin, color, glow }: Cloud) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const now = useRef<Cloud>({ elements, ionized, kelvin, color, glow });
  const redraw = useRef(() => {});
  useEffect(() => {
    now.current = { elements, ionized, kelvin, color, glow };
    redraw.current();
  });
  const kinds = elements.length;
  const perKind = ATOMS / kinds;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const still = reducedMotion();
    const atoms = placeAtoms(kinds);
    let frame = 0;
    let last = 0;
    let time = 3;
    const draw = (moment: number) => {
      const state = now.current;
      const passed = last ? Math.min(0.05, Math.max(0, moment - last) / 1000) : 0;
      last = moment;
      // Particles are faster in a hotter gas, as the square root of the temperature.
      time += passed * Math.sqrt(state.kelvin / 4000);
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const [width, height] = [canvas.clientWidth, canvas.clientHeight];
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      const [cx, cy] = [width / 2, height / 2];
      const size = Math.min(15, Math.sqrt(width * height) * 0.026);
      const [rx, ry] = [cx - size * 2.1, cy - size * 2.1];

      context.save();
      context.translate(cx, cy);
      context.scale(1, height / width);
      const light = context.createRadialGradient(0, 0, 0, 0, 0, cx);
      const tint = state.color.join(" ");
      light.addColorStop(0, `rgb(${tint} / ${0.12 + 0.5 * state.glow})`);
      light.addColorStop(0.55, `rgb(${tint} / ${0.05 + 0.2 * state.glow})`);
      light.addColorStop(1, `rgb(${tint} / 0)`);
      context.fillStyle = light;
      context.fillRect(-cx, -cx, width, width);
      context.restore();

      context.textAlign = "center";
      context.textBaseline = "middle";
      context.font = `600 ${size * 0.92}px ${getComputedStyle(canvas).fontFamily}`;
      const placed = atoms.map((atom) => {
        const lost = atom.turn < lostOf(state.ionized[atom.kind], perKind);
        atom.free = still ? Number(lost) : Math.min(1, Math.max(0, atom.free + (lost ? passed : -passed) * 1.8));
        const x = cx + atom.x * rx + size * 0.2 * Math.sin(time * 1.1 + atom.phase);
        const y = cy + atom.y * ry + size * 0.2 * Math.cos(time * 0.9 + atom.phase * 1.7);
        const turn = time * 2.6 + atom.phase;
        const bound = [x + size * 1.22 * Math.cos(turn), y + size * 1.22 * Math.sin(turn)];
        // A free electron wanders over the whole cloud.
        const away = [
          cx + rx * 1.04 * Math.sin(time * 0.62 + atom.phase * 5.1) * Math.cos(atom.phase * 3.3 + time * 0.17),
          cy + ry * 1.04 * Math.cos(time * 0.71 + atom.phase * 4.3) * Math.cos(atom.phase * 2.1 - time * 0.13),
        ];
        const ease = atom.free * atom.free * (3 - 2 * atom.free);
        return { ...atom, x, y, electron: bound.map((value, axis) => value + (away[axis] - value) * ease) };
      });
      const electron = ([x, y]: number[], free: number) => {
        context.beginPath();
        context.arc(x, y, size * (0.17 + 0.05 * free), 0, 2 * Math.PI);
        context.fillStyle = "#e9fbfc";
        context.fill();
      };
      // Free electrons pass behind the atoms and never cover the symbols.
      for (const atom of placed) if (atom.free === 1) electron(atom.electron, 1);
      for (const { x, y, kind, free } of placed) {
        const hue = elementColor(state.elements[kind]);
        context.beginPath();
        context.arc(x, y, size * 0.86, 0, 2 * Math.PI);
        context.fillStyle = "#111e26";
        context.fill();
        context.globalAlpha = 0.16 + 0.84 * free;
        context.fillStyle = hue;
        context.fill();
        context.globalAlpha = 1;
        context.lineWidth = 1.2;
        context.strokeStyle = hue;
        context.stroke();
        context.fillStyle = free > 0.5 ? "#102b31" : hue;
        context.fillText(state.elements[kind] + (free > 0.5 ? "⁺" : ""), x, y + size * 0.06);
      }
      for (const atom of placed) if (atom.free < 1) electron(atom.electron, atom.free);
      if (!still) frame = requestAnimationFrame(draw);
    };
    draw(0);
    redraw.current = still ? () => draw(0) : () => {};
    const resize = still && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => draw(0)) : null;
    resize?.observe(canvas);
    return () => { cancelAnimationFrame(frame); resize?.disconnect(); redraw.current = () => {}; };
  }, [kinds, perKind]);

  return <canvas ref={canvasRef} role="img" aria-label={`Сто атомов смеси. Потеряли электрон: ${elements
    .map((element, index) => `${element} — ${lostOf(ionized[index], perKind)} из ${perKind}`).join(", ")}`} />;
}
