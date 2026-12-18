import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PlasmaFlight from "../components/PlasmaFlight";
import { atomShares, buildPlasma, LAND } from "../lib/plasmaData";
import { createFlight } from "../lib/plasmaScene";
import { loadRealSample, realSample } from "../lib/realSample";

vi.mock("../lib/plasmaScene", async (load) => ({ ...await load<typeof import("../lib/plasmaScene")>(), createFlight: vi.fn() }));
vi.mock("../lib/realSample", async (load) => ({ ...await load<typeof import("../lib/realSample")>(), loadRealSample: vi.fn() }));

const nm = [...Array.from({ length: 40 }, (_, i) => 300 + i), ...Array.from({ length: 40 }, (_, i) => 500 + i)];
const shots = [1, 2, 3].map((shot) => ({ shotNumber: shot, values: nm.map((value) => (value === 520 ? 400 : 100)) }));
const scene = { render: vi.fn(), resize: vi.fn(), setDetail: vi.fn(), project: () => ({ x: 0.5, y: 0.5 }), dispose: vi.fn() };
const open = (onClose = () => {}) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter><PlasmaFlight onClose={onClose} /></MemoryRouter></QueryClientProvider>,
);

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.open = false; };
  vi.mocked(createFlight).mockReturnValue(scene);
  const rows = nm.map((value) => [value, ...shots.map(() => 100), 100, 100].join(","));
  const csv = ["# NSHOTS=3", "# wave,shot1,shot2,shot3,median,mean", ...rows].join("\n");
  // jsdom has no Blob.text().
  vi.mocked(loadRealSample).mockResolvedValue(Object.assign(new File([csv], "s.csv"), { text: async () => csv }));
});
afterEach(() => vi.unstubAllGlobals());

it("counts atoms, not weight, in the certified composition", () => {
  const quartz = atomShares({ SiO2: 46 });
  expect(quartz.map(({ element }) => element)).toEqual(["O", "Si"]);
  expect(quartz[0].share).toBeCloseTo(2 / 3);
  const shares = atomShares(realSample.composition);
  expect(shares.reduce((sum, { share }) => sum + share, 0)).toBeCloseTo(1);
  // SaA1 by hand: 45.99 % SiO2 is 0.7654 mol of Si among 4.114 mol of atoms (1.6065 of metals, 2.5075 of O).
  expect(shares.find(({ element }) => element === "Si")!.share).toBeCloseTo(0.186, 3);
});

it("puts every particle on the measured spectrum and none in the gap between spectrometers", () => {
  const plasma = buildPlasma(nm, shots, realSample.composition, 4000)!;
  expect(plasma.count).toBeGreaterThan(3000);
  const [gapStart, gapEnd] = [plasma.x(341), plasma.x(498)];
  for (let i = 0; i < plasma.count; i++) {
    const [x, y, z] = plasma.target.subarray(3 * i, 3 * i + 3);
    expect(Math.abs(x)).toBeLessThanOrEqual(LAND.halfWidth + 1e-4);
    expect(x > gapStart && x < gapEnd).toBe(false);
    expect(y).toBeGreaterThanOrEqual(LAND.base);
    expect(y).toBeLessThanOrEqual(LAND.base + LAND.height + 1e-4);
    expect(Math.abs(z)).toBeLessThanOrEqual(LAND.halfDepth + 1e-4);
  }
  expect(plasma.top(520)).toBeGreaterThan(plasma.top(310));
});

it("shows the finished spectrum without motion and steps with a remote", async () => {
  const frames = vi.spyOn(window, "requestAnimationFrame");
  const onClose = vi.fn();
  const view = open(onClose);
  expect(await screen.findByRole("heading", { name: "Спектр" })).toBeInTheDocument();
  await userEvent.keyboard("{PageUp}{PageUp}");
  expect(screen.getByRole("heading", { name: "Удар" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Образец" }));
  expect(screen.getByText(/O 61%/)).toBeInTheDocument();
  expect(frames).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalled();
  view.unmount();
  expect(scene.dispose).toHaveBeenCalled();
});

it("says so when the browser gives no 3D graphics", async () => {
  vi.mocked(createFlight).mockReturnValue(null);
  open();
  expect(await screen.findByRole("alert")).toHaveTextContent("не дал доступ к 3D-графике");
});
