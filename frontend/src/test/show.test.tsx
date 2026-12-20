import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import check from "../../../reports/chemcam_assay_external_v1/summary.json";
import map from "../../../reports/model_stress_v1/summary.json";
import { api, type PlasmaHeating, type PredictionAssembly, type StressResponse } from "../api/client";
import { steps, stepFromAddress } from "../lib/show";
import { holdsUpTo, type StressMap } from "../lib/stress";
import Show from "../pages/Show";

// The addresses of the reports are outside the test server's allowed files.
vi.mock("../lib/stressMap", () => ({ loadStressMap: async () => map }));
vi.mock("../lib/assayReport", async () => ({
  reportUrl: "", isAnswered: (row: { v4_value: number | null }) => row.v4_value != null,
  assayReportQuery: { queryKey: ["assayExternalCheck"], queryFn: async () => check, staleTime: Infinity },
}));
vi.mock("../lib/plasmaSample", () => ({
  sampleShares: [{ element: "O", share: 0.61 }],
  flightQuery: { queryKey: ["plasma-flight"], queryFn: async () => { throw new Error("Нет файла образца"); }, retry: false },
}));

function Address() {
  const { pathname, search } = useLocation();
  return <i data-testid="address">{pathname + search}</i>;
}
const open = (path = "/show", client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) => render(
  <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[path]}><Address /><Routes><Route path="/show" element={<Show />} /><Route path="*" element={null} /></Routes></MemoryRouter>
  </QueryClientProvider>,
);
const title = () => screen.getByRole("heading", { level: 1 }).textContent;
const number = (text: string) => steps.findIndex((step) => step.title === text) + 1;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.spyOn(api, "generate").mockResolvedValue({ spectrum_id: "s" } as never);
  vi.spyOn(api, "predict").mockResolvedValue({ prediction_id: "p" } as never);
  vi.spyOn(api, "getAssembly").mockResolvedValue({ fit_quality: 0.87, wavelength_nm: [350, 800], signal: [0, 1], components: [] } as unknown as PredictionAssembly);
  vi.spyOn(api, "plasmaHeating").mockResolvedValue({
    elements: ["Na", "Ca"], temperatures_k: [4000, 7500, 11000], ionized: [[0, 0], [0.8, 0.6], [1, 1]], brightness: [1, 4, 12],
    wavelength_nm: [393, 589], spectra: [[0, 1], [1, 0.25], [1, 0]],
    lines: [{ element: "Na", ion_stage: 1, wavelength_nm: 589, brightness: [1, 0.5, 0] }, { element: "Ca", ion_stage: 2, wavelength_nm: 393, brightness: [0, 0.5, 1] }],
  } as unknown as PlasmaHeating);
  vi.spyOn(api, "stress").mockImplementation(async (elements, shift, snr): Promise<StressResponse> => ({
    elements, shift_nm: shift, snr_db: snr, seed: 42, reference_source: "demo_fixture",
    overview: { wavelength_nm: [350, 800], low: [0, 0], high: [1, 1] },
    lenses: [{ element: "Na", line_nm: 589, reference_nm: [589], wavelength_nm: [586.5, 591.5], intensity: [0, 1] }],
    answers: [{ model_id: "builtin-nnls", training_split: null, detected: shift ? [] : elements }],
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("says only what the reports say", () => {
  const confirmed = Object.values(check.oxides).filter(({ verdict }) => verdict.confirmed);
  expect([confirmed.length, Object.keys(check.oxides).length, check.standards]).toEqual([4, 6, 71]);
  expect(check.oxides.SiO2.verdict.confirmed || check.oxides.TiO2.verdict.confirmed).toBe(false);

  const strength = map as StressMap;
  const limits = Object.fromEntries(Object.keys(strength.models).map((id) => [id, holdsUpTo(strength, id, 0)!]));
  const { "line-logistic": best, ...others } = limits;
  expect(best).toBe(0.8);
  expect(Math.max(...Object.values(others))).toBeLessThan(best);
  const atStrongNoise = strength.models["line-logistic"].exact[strength.snr_db.indexOf(0)][0];
  expect(atStrongNoise / strength.spectra_per_cell).toBeGreaterThanOrEqual(0.95);
});

it("counts every press of the remote and returns to the same step after a reload", async () => {
  const user = userEvent.setup();
  open();
  expect(title()).toBe(steps[0].title);
  await user.keyboard("{PageDown}{PageDown}{ArrowRight}{PageUp}");
  expect(title()).toBe(steps[2].title);
  await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/show?step=3"));
  await user.keyboard("{End}{PageDown}");
  expect(title()).toBe(steps.at(-1)!.title);
  await user.keyboard("{Home}{PageUp}");
  expect(title()).toBe(steps[0].title);
  expect(["7", "0", "99", "x", null].map(stepFromAddress)).toEqual([6, 0, 0, 0, 0]);
});

it("jumps to a part, and the space bar then goes on from there", async () => {
  const user = userEvent.setup();
  open();
  await user.click(screen.getByRole("button", { name: "Сломай модель" }));
  expect(title()).toBe("Шесть моделей, один образец");
  const score = await screen.findByText("назвали состав верно", { exact: false });
  expect(score).toHaveTextContent("1 из 1");
  await user.keyboard(" ");
  expect(title()).toContain("уехали на 1 нм");
  await waitFor(() => expect(screen.getByText("назвали состав верно", { exact: false })).toHaveTextContent("0 из 1"));
  expect(screen.getByText(/Сдвиг 1,0 нм/)).toBeVisible();
});

it("heats the same mixture with every press and cools it on the way back", async () => {
  const user = userEvent.setup();
  open();
  await user.click(screen.getByRole("button", { name: "Нагрев" }));
  expect(await screen.findByText(/Ярче всего светит атом Na, 589 нм/)).toBeVisible();
  expect(screen.getByTestId("heat-lost")).toHaveTextContent(/^0$/);
  await user.keyboard("{PageDown}");
  expect(screen.getByText(/Ярче всего светит ион Ca⁺, 393 нм/)).toBeVisible();
  expect(screen.getByTestId("heat-lost")).toHaveTextContent(/^70$/);
  await user.keyboard("{PageDown}");
  expect(screen.getByText(/^11.000.K$/)).toBeVisible();
  await user.keyboard("{PageUp}{PageUp}");
  expect(screen.getByText(/^4.000.K$/)).toBeVisible();
});

it("keeps the certified values hidden until the next press", async () => {
  const user = userEvent.setup();
  open(`/show?step=${number("Теперь настоящий образец SaA1")}`);
  const list = await screen.findByRole("list", { name: /Состав образца SaA1/ });
  expect(within(list).getByText("49,1%", { exact: false })).toBeVisible();
  expect(within(list).queryByText("паспорт")).toBeNull();
  await user.keyboard("{PageDown}");
  expect(within(list).getByText("46,0%", { exact: false })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("6 из 6");
});

it("keeps the loaded answers for the whole talk", async () => {
  const client = new QueryClient();
  open("/show", client);
  await waitFor(() => expect(client.getQueryCache().findAll({ queryKey: ["stress"] }).length).toBeGreaterThan(10));
  for (const query of client.getQueryCache().getAll()) expect(query.gcTime, String(query.queryKey)).toBe(Infinity);
});

it("goes on when a scene cannot be loaded, and Esc closes the talk", async () => {
  const user = userEvent.setup();
  vi.mocked(api.generate).mockRejectedValue(new Error("Сервер не отвечает"));
  open("/show?step=2");
  expect(await screen.findByText("Нет файла образца")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Сборка спектра" }));
  expect(await screen.findByText("Сервер не отвечает")).toBeVisible();
  await user.keyboard("{PageDown}{PageDown}{PageDown}");
  expect(await screen.findByRole("list", { name: /Состав образца SaA1/ })).toBeVisible();
  fireEvent.keyDown(window, { key: "Escape", repeat: true });
  expect(screen.getByTestId("address")).toHaveTextContent("/show");
  await user.keyboard("{Escape}");
  expect(screen.getByTestId("address")).toHaveTextContent("/analysis");
});
