import { describe, expect, it } from "vitest";
import { displaySeries, spikeCeiling } from "../components/plotData";
import { photonChartLayout } from "../components/chartTheme";
describe("display-only envelope", () => {
  it("retains endpoints, peaks and troughs without modifying prediction arrays", () => {
    const x = Array.from({ length: 100000 }, (_, i) => i);
    const y = x.map(() => 0);
    y[137] = 999;
    y[76291] = -321;
    const before = y.slice();
    const view = displaySeries(x, y);
    expect(view.x.length).toBeLessThanOrEqual(4000);
    expect(view.x[0]).toBe(0);
    expect(view.x.at(-1)).toBe(99999);
    expect(view.y).toContain(999);
    expect(view.y).toContain(-321);
    expect(y).toEqual(before);
    expect(x).toHaveLength(100000);
  });
});

describe("spike ceiling", () => {
  // Real shape: ChemCam AGV-2, first pixel 6.1e15, brightest resolved line 3.96e12.
  const line = [0.2, 1, 3.4, 3.96, 3.3, 0.9, 0.1].map(v => v * 1e12);
  const spectrum = [6.1e15, 3.1e12, ...Array(40).fill(1e10), ...line, ...Array(40).fill(1e10)];

  it("ignores an isolated edge pixel and keeps the brightest line", () => {
    expect(spikeCeiling(spectrum)).toBe(3.96e12);
  });

  it("never cuts a resolved line, however dominant or narrow", () => {
    expect(spikeCeiling([...Array(50).fill(1), 100, 4000, 9000, 4000, 100])).toBeUndefined();
    expect(spikeCeiling([...Array(50).fill(1), 9000, 500])).toBeUndefined();
  });

  it("handles missing values, ties and signals without positive bulk", () => {
    expect(spikeCeiling([5e9, Number.NaN, 10, 9, 8])).toBe(10);
    expect(spikeCeiling([5e9, 5e9, 10])).toBeUndefined();
    expect(spikeCeiling([])).toBeUndefined();
    expect(spikeCeiling([1e9, 0, -5])).toBeUndefined();
  });
});

describe("chart legend placement", () => {
  it("moves the legend below the axis on a narrow chart, clear of the tool buttons", () => {
    const narrow = photonChartLayout({}, { narrow: true });
    expect(narrow.legend).toMatchObject({ y: 0, yref: "container", yanchor: "bottom" });
    expect(narrow.height).toBeGreaterThan(photonChartLayout({}).height as number);
  });

  it("keeps the top legend on wide charts and a caller's own placement everywhere", () => {
    expect(photonChartLayout({}).legend).toMatchObject({ y: 1.08, yanchor: "bottom" });
    const placed = photonChartLayout({ legend: { y: -0.25 } }, { narrow: true });
    expect(placed.legend?.y).toBe(-0.25);
    expect(placed.legend?.yref).toBeUndefined();
  });
});
