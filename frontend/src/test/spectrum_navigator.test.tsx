import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpectrumNavigator } from "../components/SpectrumNavigator";

const wavelength = Array.from({ length: 451 }, (_, i) => 350 + i);
const intensity = wavelength.map((nm) => Math.exp(-(((nm - 589) / 2) ** 2)));

describe("SpectrumNavigator", () => {
  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { callback(0); return 1; });
  });
  afterEach(() => vi.restoreAllMocks());

  function setup(view?: [number, number]) {
    const onChange = vi.fn();
    render(<SpectrumNavigator wavelength={wavelength} intensity={intensity} view={view} unitsLabel="нм" onChange={onChange} />);
    return { onChange, track: screen.getByRole("group", { name: /Обзор спектра/ }) };
  }

  it("pans with arrow keys and never leaves the measured range", () => {
    const { onChange, track } = setup([500, 600]);
    fireEvent.keyDown(track, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith([510, 610]);
    fireEvent.keyDown(track, { key: "ArrowLeft", shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith([450, 550]);
  });

  it("clamps a pan past the end of the spectrum", () => {
    const { onChange, track } = setup([700, 790]);
    fireEvent.keyDown(track, { key: "ArrowRight", shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith([710, 800]);
  });

  it("zooms around the centre and resets with Home and the reset button", () => {
    const { onChange, track } = setup([500, 600]);
    fireEvent.keyDown(track, { key: "+" });
    const [a, b] = onChange.mock.lastCall![0] as [number, number];
    expect((a + b) / 2).toBeCloseTo(550);
    expect(b - a).toBeCloseTo(70);
    fireEvent.keyDown(track, { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "Полный диапазон" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("describes the visible window for assistive technology", () => {
    const { track } = setup();
    expect(track).toHaveAccessibleName(/350,0–800,0 нм/);
    expect(screen.queryByRole("button", { name: "Полный диапазон" })).not.toBeInTheDocument();
  });
});

describe("SpectrumNavigator pointer", () => {
  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { callback(0); return 1; });
  });
  afterEach(() => vi.restoreAllMocks());

  it("drawing on the full view selects a new window instead of panning", () => {
    const onChange = vi.fn();
    render(<SpectrumNavigator wavelength={wavelength} intensity={intensity} unitsLabel="нм" onChange={onChange} />);
    const track = screen.getByRole("group", { name: /Обзор спектра/ });
    vi.spyOn(track, "getBoundingClientRect").mockReturnValue({ left: 0, width: 450, top: 0, height: 56, right: 450, bottom: 56, x: 0, y: 0, toJSON: () => ({}) });
    track.setPointerCapture = vi.fn();
    fireEvent.pointerDown(track, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(track, { clientX: 200, pointerId: 1 });
    fireEvent.pointerUp(track, { pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith([450, 550]);
  });
});
