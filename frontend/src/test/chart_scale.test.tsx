import { render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Data, Layout } from "plotly.js";
import { describe, expect, it, vi } from "vitest";
import { SpectrumChart } from "../components/Chart";
import { spectrum as fixture } from "./fixtures";

const plotted = vi.hoisted(() => ({ calls: [] as { data: Data[]; layout: Partial<Layout> }[] }));
vi.mock("plotly.js-basic-dist-min", () => ({
  default: {
    react: (_node: HTMLElement, data: Data[], layout: Partial<Layout>) => {
      plotted.calls.push({ data, layout });
      return Promise.resolve();
    },
    purge: () => {},
    Plots: { resize: () => {} },
  },
}));

vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });

// The shape of a real ChemCam CCS spectrum: the first pixel is ~1500x the brightest line.
const wavelength = Array.from({ length: 200 }, (_, i) => 240.8 + i * 0.05);
const line = (nm: number) => 3.96e12 * Math.exp(-(((nm - 249.0) / 0.12) ** 2));
const measured = wavelength.map((nm, i) => (i === 0 ? 6.1e15 : 1e10 + line(nm)));

async function plot(intensity: number[]) {
  plotted.calls.length = 0;
  render(
    <MemoryRouter>
      <SpectrumChart
        spectrum={{ ...fixture, wavelength_nm: wavelength, intensity, clean_signal: null, origin: "uploaded" }}
      />
    </MemoryRouter>,
  );
  await waitFor(() => expect(plotted.calls.length).toBeGreaterThan(0));
  return plotted.calls.at(-1)!;
}

describe("spectrum chart scale", () => {
  it("scales to the signal, not to a lone artifact pixel, and marks the pixel", async () => {
    const { data, layout } = await plot(measured);
    const [bottom, top] = layout.yaxis?.range as [number, number];
    expect(top).toBeGreaterThan(3.9e12);
    expect(top).toBeLessThan(5e12);
    expect(bottom).toBeLessThan(1e10);
    expect(bottom).toBeGreaterThan(-5e11);
    const marker = data.find((trace) => "uid" in trace && trace.uid === "above-scale") as {
      x: number[];
      customdata: number[];
    };
    expect(marker.x).toEqual([wavelength[0]]);
    expect(marker.customdata).toEqual([6.1e15]);
  });

  it("leaves the usual autorange for spectra without such a pixel", async () => {
    const { data, layout } = await plot(measured.map((value, i) => (i === 0 ? 1e10 : value)));
    expect(layout.yaxis?.range).toBeUndefined();
    expect(data.some((trace) => "uid" in trace && trace.uid === "above-scale")).toBe(false);
  });
});
