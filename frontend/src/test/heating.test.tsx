import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api, type PlasmaHeating } from "../api/client";
import { bestAt, brightestLine, frameAt, glowColor } from "../lib/heating";
import { Heating } from "../pages/Heating";

vi.stubGlobal("matchMedia", () => ({ matches: true }));

const data: PlasmaHeating = {
  elements: ["Na", "Ca"], atoms_cm3: 1e17, path_length_cm: 1e-4, instrumental_fwhm_nm: 0.8,
  temperatures_k: [4000, 5000, 6000], electron_density_cm3: [1e15, 2e15, 3e15],
  ionized: [[0, 0], [0.5, 0.2], [1, 0.8]], brightness: [1, 4, 12],
  wavelength_nm: [393, 500, 589], spectra: [[0, 0, 1], [0.4, 0, 1], [1, 0, 0.25]],
  lines: [
    { element: "Na", ion_stage: 1, wavelength_nm: 589.2, brightness: [0.5, 1, 0.5] },
    { element: "Ca", ion_stage: 2, wavelength_nm: 393.4, brightness: [0, 0.2, 1] },
  ],
};

function open() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><Heating /></MemoryRouter></QueryClientProvider>);
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("draws a straight line between two calculated temperatures", () => {
  expect(frameAt(data, 4500)).toEqual({ ionized: [0.25, 0.1], brightness: 2.5, spectrum: [0.2, 0, 1], lines: [0.75, 0.1] });
  expect(frameAt(data, 5000).ionized).toEqual([0.5, 0.2]);
  expect(frameAt(data, 4000).spectrum).toEqual(data.spectra[0]);
  expect(frameAt(data, 6000).spectrum).toEqual(data.spectra[2]);
  // Here one peak takes over from the other: the highest still reaches the top.
  expect(Math.max(...frameAt(data, 5600).spectrum)).toBe(1);
});

it("finds the brightest line and the best temperature of every line", () => {
  expect(brightestLine(data, data.spectra[0])).toBe(0);
  expect(brightestLine(data, data.spectra[2])).toBe(1);
  expect(bestAt(data, 0)).toEqual({ kelvin: 5000, atEnd: false });
  expect(bestAt(data, 1)).toEqual({ kelvin: 6000, atEnd: true });
  const [red, , blue] = glowColor([420, 589], [0, 1]);
  expect(red).toBeGreaterThan(blue);
});

it("tells what the slider changes", async () => {
  vi.spyOn(api, "plasmaHeating").mockResolvedValue(data);
  open();
  expect(await screen.findByRole("heading", { name: "Ярче всего светит атом Na, 589 нм" })).toBeVisible();
  expect(screen.getByTestId("heat-lost")).toHaveTextContent(/^0$/);
  fireEvent.change(screen.getByRole("slider", { name: "Температура" }), { target: { value: "6000" } });
  expect(screen.getByRole("heading", { name: "Ярче всего светит ион Ca⁺, 393 нм" })).toBeVisible();
  expect(screen.getByTestId("heat-lost")).toHaveTextContent(/^90$/);
  expect(screen.getByRole("img", { name: /Na — 50 из 50, Ca — 40 из 50/ })).toBeVisible();
  expect(screen.getByText(/Света в этом диапазоне в 12 раз больше/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /^Na, 589 нм: поставить/ }));
  expect(screen.getByRole("slider")).toHaveValue("5000");
  expect(screen.getByText(/Света в этом диапазоне в 4 раза больше/)).toBeVisible();
});

it("heats step by step without motion, stops at the end and starts again", async () => {
  vi.spyOn(api, "plasmaHeating").mockResolvedValue(data);
  open();
  const slider = await screen.findByRole("slider");
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole("button", { name: "Нагреть" }));
  await vi.waitFor(() => expect(slider).toHaveValue("5000"), { timeout: 2000 });
  await vi.waitFor(() => expect(slider).toHaveValue("6000"), { timeout: 2000 });
  fireEvent.click(screen.getByRole("button", { name: "Нагреть" }));
  expect(slider).toHaveValue("4000");
  fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
  expect(screen.getByRole("button", { name: "Нагреть" })).toBeVisible();
});

it("offers to repeat a failed calculation", async () => {
  vi.spyOn(api, "plasmaHeating").mockRejectedValueOnce(new Error("нет связи")).mockResolvedValue(data);
  open();
  await userEvent.click(await screen.findByRole("button", { name: "Повторить" }));
  expect(await screen.findByRole("slider")).toBeVisible();
});
