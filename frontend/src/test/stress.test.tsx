import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import report from "../../../reports/model_stress_v1/summary.json";
import { api, type StressResponse } from "../api/client";
import { contestants, holdsUpTo, noises, shifts, verdict, type StressMap } from "../lib/stress";
import { Stress } from "../pages/Stress";

// The address of the report is outside the test server's allowed files.
vi.mock("../lib/stressMap", () => ({ loadStressMap: async () => report }));

vi.stubGlobal("matchMedia", () => ({ matches: true }));

const map = report as StressMap;
const answer = (elements: string[], shift: number, snr: number | null, split = map.training_splits["line-logistic-robust"]): StressResponse => ({
  elements, shift_nm: shift, snr_db: snr, seed: 42, reference_source: "demo_fixture",
  overview: { wavelength_nm: [350, 800], low: [0, 0], high: [1, 1] },
  lenses: elements.map((element) => ({ element, line_nm: 589, reference_nm: [589], wavelength_nm: [586.5, 589, 591.5], intensity: [0, 1, 0] })),
  answers: [
    { model_id: "builtin-nnls", training_split: null, detected: shift > 0.2 ? [] : elements },
    { model_id: "line-logistic-robust", training_split: split, detected: snr === null ? elements : [...elements, "He"] },
  ],
});

function open(path = "/stress", split?: string) {
  vi.spyOn(api, "stress").mockImplementation(async (elements, shift, snr) => answer(elements, shift, snr, split));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}><Stress /></MemoryRouter></QueryClientProvider>);
}
afterEach(() => { vi.restoreAllMocks(); });
const card = (name: string) => screen.getByRole("heading", { name }).closest("li")!;

it("shows what a model missed, what it invented and which models are absent", async () => {
  open("/stress?shift=4&noise=3");
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("0 из 2"));
  expect(within(card("Шаблоны")).getByText("Ошиблась")).toBeVisible();
  expect(within(card("Шаблоны")).getAllByText("пропущен")).toHaveLength(3);
  expect(card("Поиск слабых следов")).toHaveTextContent("+He");
  expect(within(card("Случайный лес")).getByText("Не установлена")).toBeVisible();
  expect(api.stress).toHaveBeenCalledWith(["H", "Na", "Fe"], 0.4, 0, expect.anything());
});

it("repairs the spectrum and ignores broken addresses", async () => {
  open("/stress?shift=99&noise=-1&sample=x");
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 из 2"));
  expect(screen.getByRole("button", { name: "Починить" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Mg · Ca · Fe" }));
  await waitFor(() => expect(api.stress).toHaveBeenCalledWith(["Mg", "Ca", "Fe"], 0, null, expect.anything()));
});

it("keeps the map beside the answer it belongs to while the next one is loading", async () => {
  open();
  await waitFor(() => expect(card("Шаблоны")).toHaveTextContent("100% верных ответов"));
  let arrive = () => {};
  vi.mocked(api.stress).mockImplementation((elements, shift, snr) => new Promise((resolve) => { arrive = () => resolve(answer(elements, shift, snr)); }));
  fireEvent.change(screen.getByRole("slider", { name: "Шум" }), { target: { value: "5" } });
  fireEvent.change(screen.getByRole("slider", { name: "Сдвиг шкалы" }), { target: { value: "9" } });
  expect(screen.getByRole("slider", { name: "Сдвиг шкалы" })).toHaveValue("9");
  expect(card("Шаблоны")).toHaveTextContent("Верно");
  expect(card("Шаблоны")).toHaveTextContent("100% верных ответов");
  await waitFor(() => expect(api.stress).toHaveBeenCalledWith(["H", "Na", "Fe"], 0.9, -10, expect.anything()));
  arrive();
  await waitFor(() => expect(card("Шаблоны")).toHaveTextContent("Ошиблась"));
  expect(card("Шаблоны")).toHaveTextContent("0% верных ответов");
});

it("hides the map of a model trained on another set and recovers after a failure", async () => {
  open("/stress", "older");
  await waitFor(() => expect(card("Поиск слабых следов")).toHaveTextContent("Карты прочности нет"));
  expect(card("Поиск слабых следов")).toHaveTextContent("make line-model-robust");

  vi.mocked(api.stress).mockRejectedValueOnce(new Error("Сбой"));
  fireEvent.change(screen.getByRole("slider", { name: "Шум" }), { target: { value: "5" } });
  await userEvent.click(await screen.findByRole("button", { name: "Повторить" }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 из 2"));
});

it("breaks step by step up to the end and stops", async () => {
  open("/stress?shift=8");
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 из 2"));
  await userEvent.click(screen.getByRole("button", { name: "Ломать сдвигом" }));
  expect(screen.getByRole("button", { name: "Остановить" })).toBeVisible();
  await screen.findByRole("button", { name: "Ломать сдвигом" }, { timeout: 5000 });
  expect(screen.getByRole("slider", { name: "Сдвиг шкалы" })).toHaveValue("10");
}, 10_000);

it("has a published map for exactly the positions of the sliders", () => {
  expect(map.shifts_nm).toEqual(shifts);
  expect(map.snr_db).toEqual(noises.map(({ snr }) => snr));
  expect(Object.keys(map.models).sort()).toEqual(Object.keys(contestants).sort());
  expect(holdsUpTo(map, "builtin-nnls", 0)).toBe(0.2);
  expect(holdsUpTo(map, "line-logistic-robust", 5)).toBeNull();
  // The card says that windows around the lines hold the largest shift under moderate noise.
  for (const row of [0, 1, 2, 3]) for (const id of Object.keys(contestants).filter((name) => name !== "line-logistic"))
    expect(holdsUpTo(map, "line-logistic", row)!).toBeGreaterThan(holdsUpTo(map, id, row) ?? -1);
  expect(verdict(["H", "Na"], ["Na", "He"])).toEqual({ missed: ["H"], extra: ["He"] });
});
