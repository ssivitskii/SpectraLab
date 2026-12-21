import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import check from "../../../reports/chemcam_assay_external_v1/summary.json";
import profile from "../../../reports/adaptation_v4/calcium-zero-20261019T190232-12a3f9cb/research_profile.json";
import assay from "../../../reports/chemcam_assay_v4/summary.json";
import intake from "../../../data/reference/chemcam_adaptation_intake.json";
import cv from "../../../reports/chemcam_cv_v1/summary.json";
import map from "../../../reports/model_stress_v1/summary.json";
import data from "../../../reports/presentation_data_v1/summary.json";
import { api, type PlasmaHeating, type PredictionAssembly, type StressResponse } from "../api/client";
import { questions, stepFromAddress, steps, talkLength } from "../lib/show";
import { bytes, scientific } from "../lib/spectraPicture";
import { holdsUpTo, type StressMap } from "../lib/stress";
import Show from "../pages/Show";

// The addresses of the reports are outside the test server's allowed files.
vi.mock("../lib/stressMap", () => ({ loadStressMap: async () => map }));
vi.mock("../lib/assayReport", async () => ({
  reportUrl: "", isAnswered: (row: { v4_value: number | null }) => row.v4_value != null,
  assayReportQuery: { queryKey: ["assayExternalCheck"], queryFn: async () => check, staleTime: Infinity },
}));
vi.mock("../lib/presentationData", () => ({
  presentationDataQuery: { queryKey: ["presentation-data"], queryFn: async () => data, staleTime: Infinity },
}));
vi.mock("../lib/sampleSpectrum", async (original) => ({
  ...await original<typeof import("../lib/sampleSpectrum")>(),
  sampleSpectrumQuery: { queryKey: ["sample-spectrum"], queryFn: async () => { throw new Error("Нет спектра образца"); }, retry: false },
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

it("shows on the data slides the counts of the reports", async () => {
  open(`/show?step=${number("Учим на одних образцах, проверяем на других")}`);
  const parts = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
  const count = (name: string) => Number(parts.find((text) => text?.includes(name))?.match(/\d+/)?.[0]);
  expect(count("Обучение") + count("Интервалы") + count("Оценка")).toBe(cv.standards);
  expect(count("Разовая проверка")).toBe(check.standards);
  expect(cv.spectral_points).toBe(6144);
  expect(steps.find((step) => step.scene === "unknown")?.title).toContain("6 144");
});

it("tells where the data come from as the intake records it", async () => {
  const taken = intake.records.filter(({ status }) => status === "downloaded");
  const days = new Set(taken.map(({ session_id: session }) => session));
  open(`/show?step=${number("Измерения взяты из открытого архива NASA")}`);
  const facts = screen.getByRole("list", { name: "Данные в числах" }).textContent!.replace(/\s/g, " ");
  expect(facts).toContain(`${taken.length} образцов`);
  expect(facts).toContain(`${days.size} день`);
  expect(facts).toContain(`${Math.round(intake.total_downloaded_bytes / 1e6)} МБ`);
  expect(new Set([...days].map((day) => day.split("-").at(-3)))).toEqual(new Set(["2013", "2017", "2018", "2019"]));
  expect(steps.find(({ scene }) => scene === "source")!.kind).toContain(intake.provenance.doi);
});

it("shows one training example and all the spectra", async () => {
  const user = userEvent.setup();
  open(`/show?step=${number("Один пример: спектр и паспорт")}`);
  const record = intake.records.find(({ composition_row: row }) => row.Target === data.example.name)!;
  const passport = await screen.findByRole("list", { name: /Паспортный состав/ });
  for (const [oxide, value] of Object.entries(data.example.composition)) expect(Number(record.composition_row[oxide as "MgO"])).toBe(value);
  expect(within(passport).getByText("21,03%", { exact: false })).toBeVisible();
  expect(scientific("7.5460661e+12")).toBe("7,55·10¹²");
  await user.keyboard("{PageDown}");
  expect(await screen.findByRole("heading", { level: 2, name: "288 расчётных спектров" })).toBeVisible();
  expect(screen.getByRole("heading", { level: 2, name: `${cv.standards + check.standards} измерений` })).toBeVisible();
  for (const { rows, columns } of [data.measured, data.computed]) expect(bytes(rows).length % columns).toBe(0);
  expect(bytes(data.measured.rows).length / data.measured.columns).toBe(data.measured.names.length);
});

it("replays the training that chose the stored model", async () => {
  const { steps: path, chosen } = data.training;
  expect(chosen).toBe(assay.fitting.MgO.components);
  expect(data.training.truth.length).toBe(assay.fitting.MgO.fit);
  // The words of the slide: fewer features and more features both make the error on unseen samples larger.
  const errors = path.map(({ rmse_held_out: error }) => error);
  expect(errors.indexOf(Math.min(...errors)) + 1).toBe(chosen);
  expect(path.at(-1)!.rmse_own).toBeLessThan(path[chosen - 1].rmse_own);
  open(`/show?step=${number("Как модель учится")}`);
  expect((await screen.findByText("Признаков в модели")).nextElementSibling).toHaveTextContent(`${chosen}`);
});

it("describes the models as they are stored", () => {
  open(`/show?step=${number("Что у моделей под капотом")}`);
  const row = (name: string) => screen.getByRole("heading", { level: 2, name }).closest("li")!.textContent!.replace(/\s/g, "");
  const { states, plan, C } = profile.original_v3_profile;
  const sizes = [states.Na, states.Mg, states.Fe].map((state) => state.coef.length).concat(profile.members[0].state.mean.length);
  const measured = row("Элементы в измерениях");
  expect(measured).toContain(String(plan.grid_nm.points));
  expect(measured).toContain(`${Math.min(...sizes)}–${Math.max(...sizes)}признака`);
  expect(measured).toContain(`${profile.members.length}SVM`);
  const { SiO2, Al2O3, MgO } = assay.fitting;
  const components = [SiO2, Al2O3, MgO].map((oxide) => oxide.components);
  expect(row("Содержание оксидов")).toContain(`${components.join(",")}компонент`);

  open(`/show?step=${number("Как модели обучали и настраивали")}`);
  const table = screen.getByRole("table").textContent!;
  const { fit, calibrate, tune } = profile.original_v3_profile.provenance.partition;
  expect(table).toContain(`${fit.physical_ids.length} материалов — веса, ${calibrate.physical_ids.length} — калибровка, ${tune.physical_ids.length} — пороги`);
  expect(profile.members.every(({ state }) => state.learner === "rbf" && state.C === 10 && Math.abs(state.gamma - 0.1 / 84) < 1e-12)).toBe(true);
  expect(C).toBe(1);
  const { fit: weights, calibration, evaluation } = assay.split_counts;
  expect(table).toContain(`${weights} — веса, ${calibration} — интервалы, ${evaluation} — оценка`);
});

it("fits the talk in five minutes and keeps the rest for questions", () => {
  expect(steps.slice(0, talkLength).every((step) => !step.extra)).toBe(true);
  expect(steps[talkLength - 1].scene).toBe("questions");
  // Read aloud calmly, 110 words a minute, with two seconds for every press of the remote.
  // Symbols and units a speaker would stumble on stay in the line below.
  const speech = steps.slice(0, talkLength).map((step) => step.text);
  const minutes = speech.join(" ").split(/\s+/).filter((word) => /[а-яёa-z0-9]/i.test(word)).length / 110 + (talkLength - 1) * 2 / 60;
  expect(minutes).toBeGreaterThan(4.75);
  expect(minutes).toBeLessThanOrEqual(5.1);
  for (const text of speech) expect(text).not.toMatch(/[₀-₉⁺→±−%°()]|п\.п\.| нм| K\b|PLS/);
  for (const { question, slide } of questions) if (slide) expect(steps.some((step) => step.scene === slide[0] && step.at === (slide[1] ?? 0)), question).toBe(true);
});

it("counts every press of the remote, stops at the questions and returns to the same step after a reload", async () => {
  const user = userEvent.setup();
  open();
  expect(title()).toBe(steps[0].title);
  await user.keyboard("{PageDown}{PageDown}{ArrowRight}{PageUp}");
  expect(title()).toBe(steps[2].title);
  await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/show?step=3"));
  await user.keyboard("{End}{PageDown}");
  expect(title()).toBe("Спасибо! Вопросы?");
  expect(screen.getByText(`${talkLength} / ${talkLength}`)).toBeVisible();
  await user.keyboard("{Home}{PageUp}");
  expect(title()).toBe(steps[0].title);
  expect(["7", "0", "99", "x", null].map(stepFromAddress)).toEqual([6, 0, 0, 0, 0]);
});

it("opens the reserve from its part and turns it apart from the talk", async () => {
  const user = userEvent.setup();
  open();
  await user.click(screen.getByRole("button", { name: "Запас" }));
  expect(title()).toBe(steps[talkLength].title);
  expect(screen.getByText(`Запас 1 / ${steps.length - talkLength}`)).toBeVisible();
  await user.keyboard("{PageUp}");
  expect(title()).toBe(steps[talkLength].title);
  await user.keyboard("{End}");
  expect(title()).toBe(steps.at(-1)!.title);
  await user.click(screen.getByRole("button", { name: "К вопросам" }));
  expect(title()).toBe("Спасибо! Вопросы?");
  expect(screen.getByRole("button", { name: "Следующий шаг" })).toBeDisabled();
});

it("shows the slide that answers a question and comes back to the same answer", async () => {
  const user = userEvent.setup();
  open(`/show?step=${talkLength}`);
  await user.click(screen.getByRole("button", { name: "Чем это лучше справочника линий?" }));
  await user.click(screen.getByRole("button", { name: /Показать слайд/ }));
  expect(title()).toBe("Почему окно надёжнее точки");
  await user.click(screen.getByRole("button", { name: "К вопросам" }));
  expect(title()).toBe("Спасибо! Вопросы?");
  expect(screen.getByRole("heading", { level: 2, name: "Чем это лучше справочника линий?" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "К вопросам" })).toBeNull();
});

it("breaks the scale in one press and keeps the map in the reserve", async () => {
  const user = userEvent.setup();
  open(`/show?step=${number("Сломаем: шкала прибора сбилась на 1 нм")}`);
  await waitFor(() => expect(screen.getByText("назвали состав верно", { exact: false })).toHaveTextContent("0 из 1"));
  expect(screen.getByText(/Сдвиг 1,0 нм/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Запас" }));
  await user.keyboard("{PageDown}".repeat(number("Дольше всех держится регрессия по окнам") - talkLength - 1));
  expect(await screen.findByRole("cell", { name: "до 0,8 нм" })).toBeVisible();
});

it("heats the mixture from the coldest to the hottest point in one press", async () => {
  open(`/show?step=${number("Состав тот же, а спектр другой")}`);
  expect(await screen.findByText(/^11.000.K$/)).toBeVisible();
  expect(screen.getByText(/Ярче всего светит ион Ca⁺, 393 нм/)).toBeVisible();
  expect(screen.getByTestId("heat-lost")).toHaveTextContent(/^100$/);
});

it("puts the certified values next to the estimates of the real sample", async () => {
  open(`/show?step=${number("Открываем паспорт нашего образца")}`);
  const list = await screen.findByRole("list", { name: /Состав образца SaA1/ });
  expect(within(list).getByText("49,1%", { exact: false })).toBeVisible();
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
  expect(await screen.findByText("Нет спектра образца")).toBeVisible();
  await user.keyboard("{PageDown}{PageDown}");
  expect(await screen.findByText("Нет файла образца")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Проверка" }));
  expect(await screen.findByRole("list", { name: /Состав образца SaA1/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Запас" }));
  await user.keyboard("{PageDown}".repeat(number("Модель складывает спектр из шаблонов") - talkLength - 1));
  expect(await screen.findByText("Сервер не отвечает")).toBeVisible();
  fireEvent.keyDown(window, { key: "Escape", repeat: true });
  expect(screen.getByTestId("address")).toHaveTextContent("/show");
  await user.keyboard("{Escape}");
  expect(screen.getByTestId("address")).toHaveTextContent("/analysis");
});
