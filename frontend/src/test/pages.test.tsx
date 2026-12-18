import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { Analysis } from "../pages/Analysis";
import { Generator } from "../pages/Generator";
import { Experiments } from "../pages/Experiments";
vi.mock("../components/Chart", () => ({
  SpectrumChart: () => <div aria-label="Спектр образца" />,
  Chart: () => <div aria-label="График эксперимента" />,
}));
import { capability, spectrum, prediction } from "./fixtures";
function wrap(element: React.ReactNode, route = "/analysis") {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        })
      }
    >
      <MemoryRouter initialEntries={[route]}>{element}</MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(api, "capabilities").mockResolvedValue(capability);
  vi.spyOn(api, "spectra").mockResolvedValue({ items: [], next_cursor: null });
  vi.spyOn(api, "jobs").mockResolvedValue([]);
  vi.spyOn(api, "experimentCatalog").mockResolvedValue({
    items: [],
    next_cursor: null,
  });
  vi.spyOn(api, "models").mockResolvedValue([
    {
      model_id: "builtin-nnls",
      version: "1",
      model_type: "BaselineNNLS",
      ready: true,
      score_kind: "nnls",
      calibrated: false,
      data_source: "demo_fixture",
      applicability: "synthetic",
    },
  ]);
  vi.spyOn(api, "elements").mockResolvedValue({
    elements: ["H", "Na", "He", "Fe"],
    ion_stage: 1,
    reference: { source: "demo_fixture" },
    line_counts: { H: 3 },
  });
});
describe("Analysis states", () => {
  it("guides a newcomer and hides recognition until there is a spectrum", () => {
    wrap(<Analysis />);
    expect(screen.getByText("Откройте готовый пример или загрузите свой файл.")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Шаги анализа" }).querySelector("[aria-current=step]")).toHaveTextContent("Спектр");
    expect(screen.queryByRole("button", { name: "Распознать элементы" })).toBeNull();
  });
  it("shows API errors", async () => {
    vi.spyOn(api, "spectrum").mockRejectedValue(new Error("Спектр не найден"));
    wrap(<Analysis />, `/analysis?spectrum=${spectrum.spectrum_id}`);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Спектр не найден",
    );
  });
  it("renders real response contract and score, without percent probability", async () => {
    vi.spyOn(api, "spectrum").mockResolvedValue(spectrum);
    const predict = vi.spyOn(api, "predict").mockResolvedValue(prediction);
    wrap(<Analysis />, `/analysis?spectrum=${spectrum.spectrum_id}`);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Распознать элементы" }),
      ).toBeEnabled(),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Распознать элементы" }),
    );
    expect(
      await screen.findByLabelText("Результат распознавания"),
    ).toHaveTextContent("0.8000");
    expect(predict).toHaveBeenCalledWith(
      spectrum.spectrum_id,
      "builtin-nnls",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(screen.getByText("Демонстрационные данные")).toBeInTheDocument();
    expect(screen.getByText(/^Найдено: .+ Нажмите на символ/)).toBeInTheDocument();
  });
  it("permits no detections", async () => {
    vi.spyOn(api, "spectrum").mockResolvedValue(spectrum);
    vi.spyOn(api, "predict").mockResolvedValue({
      ...prediction,
      detected_elements: [],
    });
    wrap(<Analysis />, `/analysis?spectrum=${spectrum.spectrum_id}`);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Распознать элементы" }),
      ).toBeEnabled(),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Распознать элементы" }),
    );
    expect(
      await screen.findByText("Поддерживаемые элементы не обнаружены."),
    ).toBeInTheDocument();
  });
});
it("generator preserves truth separately and exposes analysis link", async () => {
  const call = vi.spyOn(api, "generate").mockResolvedValue(spectrum);
  wrap(<Generator />, "/generator");
  await userEvent.click(
    await screen.findByRole("button", { name: "H · стадия 1" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Сгенерировать спектр" }),
  );
  expect(
    await screen.findByText("Истинный состав (генератор)"),
  ).toBeInTheDocument();
  expect(call.mock.calls[0][0]).toEqual(
    expect.objectContaining({
      elements: ["H"],
      component_weights: [1],
      seed: 42,
    }),
  );
  expect(
    screen.getByRole("link", { name: /Передать на анализ/ }),
  ).toHaveAttribute("href", `/analysis?spectrum=${spectrum.spectrum_id}`);
});
it("lets users replace element weights without inserting a zero", async () => {
  const call = vi.spyOn(api, "generate").mockResolvedValue(spectrum);
  const user = userEvent.setup();
  wrap(<Generator />, "/generator");
  await user.click(await screen.findByRole("button", { name: "H · стадия 1" }));
  const weight = screen.getByRole("spinbutton", { name: "Вклад H" });
  await user.clear(weight);
  expect(weight).toHaveValue(null);
  await user.type(weight, "2.5");
  expect(weight).toHaveValue(2.5);
  await user.click(screen.getByRole("button", { name: "Сгенерировать спектр" }));
  await waitFor(() => expect(call).toHaveBeenCalled());
  expect(call.mock.calls[0][0].component_weights).toEqual([2.5]);
});
it("experiments empty state shows command, no invented charts", async () => {
  vi.spyOn(api, "experiments").mockResolvedValue([]);
  wrap(<Experiments />, "/experiments");
  expect(await screen.findByText("Экспериментов пока нет")).toBeInTheDocument();
  expect(screen.getByText("make demo")).toBeInTheDocument();
  expect(
    screen.queryByLabelText("График эксперимента"),
  ).not.toBeInTheDocument();
});
