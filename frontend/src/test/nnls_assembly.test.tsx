import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, type PredictionAssembly } from "../api/client";
import { NnlsAssembly } from "../components/NnlsAssembly";
import { assemblyEnds } from "../lib/assemblyScene";

const component = (element: string, weight: number, fit_quality: number) => ({
  element, weight, score: weight * 0.9, threshold: 0.2, detected: weight * 0.9 >= 0.2, fit_quality, contribution: [0, weight],
});
const assembly: PredictionAssembly = {
  prediction_id: "p", wavelength_nm: [400, 500], signal: [0, 1], fit_quality: 0.9,
  components: [component("Fe", 0.8, 0.5), component("Na", 0.5, 0.9), component("He", 0.002, 0.9)],
};

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const open = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><NnlsAssembly predictionId="p" /></QueryClientProvider>);
  await userEvent.click(screen.getByRole("button", { name: "Показать, как модель собрала спектр" }));
};

it("asks for the assembly on demand and explains every score", async () => {
  const request = vi.spyOn(api, "getAssembly").mockResolvedValue(assembly);
  await open();
  expect(request).toHaveBeenCalledOnce();
  expect(await screen.findByRole("img", { name: "Сборка спектра из шаблонов: Fe, Na. Совпадение 90%." })).toBeVisible();
  expect(screen.getByRole("button", { name: /Fe · Железо/ })).toHaveTextContent("Вес 0,80 × совпадение 90% = оценка 0,72. Порог 0,20 пройден.");
  expect(screen.getByRole("button", { name: /4\. Остаток/ })).toHaveTextContent("Порог не прошли: гелий (меньше 0,01).");
  // Arrow keys work without another click.
  await userEvent.keyboard("{ArrowLeft}");
  expect(screen.getByRole("button", { current: "step" })).toHaveTextContent("3. Na");
});

it("shows why the assembly is refused", async () => {
  vi.spyOn(api, "getAssembly").mockRejectedValue(new Error("Модель или справочник изменились"));
  await open();
  expect(await screen.findByText(/Модель или справочник изменились/)).toBeVisible();
});

it("has a step for the spectrum, each detected element and the remainder", () => {
  expect(assemblyEnds(0)).toHaveLength(2);
  expect(assemblyEnds(3)).toHaveLength(5);
});
