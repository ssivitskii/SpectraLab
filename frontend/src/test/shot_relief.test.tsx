import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SeriesChart } from "../components/SeriesChart";
import { buildRelief, pickRelief, reliefHeight, reliefProjection, type ReliefView } from "../lib/shotRelief";
import type { SeriesShotDiagnostic } from "../api/client";

vi.mock("../components/Chart", () => ({ Chart: () => <div data-testid="flat-chart" /> }));

const view: ReliefView = { azimuth: 0, elevation: 30, width: 900, height: 450, root: false };

describe("shot relief geometry", () => {
  it("keeps the height and wavelength of a one-sample line when points are merged", () => {
    const nm = Array.from({ length: 4000 }, (_, i) => 300 + i * 0.1);
    const values = nm.map((_, i) => (i === 1777 ? 12 : 1));
    const row = buildRelief(nm, [{ shotNumber: 1, values }], 200)!.rows[0];
    expect(row.nm.length).toBe(200);
    const top = row.value.indexOf(12);
    expect(row.nm[top]).toBeCloseTo(nm[1777], 9);
  });

  it("breaks the ridge between spectrometers instead of bridging missing wavelengths", () => {
    const nm = [...Array.from({ length: 50 }, (_, i) => 240 + i), ...Array.from({ length: 50 }, (_, i) => 382 + i)];
    const relief = buildRelief(nm, [{ shotNumber: 1, values: nm.map(() => 5) }])!;
    expect([...relief.rows[0].gap].flatMap((gap, i) => (gap ? [i] : []))).toEqual([50]);
    const p = reliefProjection(relief, view);
    expect(pickRelief(relief, view, p.x(335, 0), p.floor(335, 0) - 5)).toBeNull();
  });

  it("breaks the ridge at a gap of a few nanometres between different sampling steps", () => {
    // The second and third ChemCam spectrometers: 469.09 and 473.18 nm, steps 0.05 and 0.2 nm.
    const nm = [...Array.from({ length: 4600 }, (_, i) => 239.14 + i * 0.05), ...Array.from({ length: 2160 }, (_, i) => 473.18 + i * 0.2)];
    const row = buildRelief(nm, [{ shotNumber: 1, values: nm.map(() => 5) }])!.rows[0];
    const gaps = [...row.gap].flatMap((gap, i) => (gap ? [row.nm[i]] : []));
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toBeCloseTo(473.18, 6);
  });

  it("leaves out a lone artifact sample and scales to the real lines", () => {
    const nm = Array.from({ length: 100 }, (_, i) => 240 + i);
    const values = nm.map((_, i) => (i === 0 ? 9000 : i === 40 ? 20 : 2));
    const relief = buildRelief(nm, [{ shotNumber: 1, values }, { shotNumber: 2, values }])!;
    expect(relief.ceiling).toBe(20);
    expect(relief.hiddenNm).toEqual([240, 240]);
    expect(relief.rows.every((row) => !row.value.includes(9000))).toBe(true);
  });

  it("reports the front ridge, never the one hidden behind it", () => {
    const nm = [400, 500, 600];
    const relief = buildRelief(nm, [{ shotNumber: 1, values: [10, 10, 10] }, { shotNumber: 2, values: [10, 10, 10] }])!;
    const p = reliefProjection(relief, view);
    const hidden = { x: p.x(500, 1), y: p.floor(500, 1) - 1 };
    expect(pickRelief(relief, view, hidden.x, hidden.y)).toEqual({ row: 0, vertex: 1 });
    expect(pickRelief(relief, view, p.x(500, 1), p.floor(500, 1) - p.lift + 1)).toEqual({ row: 1, vertex: 1 });
  });

  it("draws negative background on the floor", () => {
    expect(reliefHeight(-3, 10, true)).toBe(0);
    expect(reliefHeight(2.5, 10, true)).toBe(0.5);
    expect(reliefHeight(2.5, 10, false)).toBe(0.25);
  });
});

describe("series view switch", () => {
  beforeEach(() => void vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null));

  const shot = (shot_number: number, status: string) => ({ shot_number, status }) as SeriesShotDiagnostic;
  const previewShots = [1, 2, 3].map((shotNumber) => ({ shotNumber, values: [1, 2, 3] }));

  it("opens the relief on request and names only the groups present", async () => {
    render(<SeriesChart previewWavelengths={[400, 500, 600]} previewShots={previewShots} shots={[shot(2, "accepted"), shot(3, "accepted")]} />);
    expect(screen.getByTestId("flat-chart")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "3D-рельеф" }));
    expect(screen.getByRole("img", { name: /выстрелов 3, 400–600 нм/ })).toBeInTheDocument();
    expect(screen.queryByTestId("flat-chart")).toBeNull();
    expect(screen.getByText("Пропущены в начале серии")).toBeInTheDocument();
    expect(screen.queryByText("Отклонённые")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "График" }));
    expect(screen.getByTestId("flat-chart")).toBeInTheDocument();
  });

  it("is not offered for a saved series without its single shots", () => {
    render(<SeriesChart aggregate={[]} />);
    expect(screen.queryByRole("button", { name: "3D-рельеф" })).toBeNull();
  });
});
