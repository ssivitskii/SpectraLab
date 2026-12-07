import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { Analysis } from "../pages/Analysis";
import { capability, model, spectrum } from "./fixtures";

vi.mock("../components/Chart", () => ({ SpectrumChart: () => <div>график</div> }));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(api, "capabilities").mockResolvedValue(capability);
  vi.spyOn(api, "models").mockResolvedValue([model]);
  vi.spyOn(api, "spectra").mockResolvedValue({ items: [], next_cursor: null });
  vi.spyOn(api, "spectrum").mockResolvedValue(spectrum);
});

function Params() {
  return <span data-testid="params">{useLocation().search}</span>;
}

function mount(params = "") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/analysis?spectrum=${spectrum.spectrum_id}${params}`]}>
        <Params />
        <Analysis />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("keeps result, diagnostics and library in tabs and stores the choice in the URL", async () => {
  const user = userEvent.setup();
  mount();
  const result = await screen.findByRole("tab", { name: "Результат" });
  expect(result).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel", { name: "Результат" })).toHaveTextContent("Запустите распознавание");

  await user.click(screen.getByRole("tab", { name: "Диагностика" }));
  expect(screen.getByTestId("params")).toHaveTextContent("tab=diagnostics");
  expect(screen.getByRole("tabpanel", { name: "Диагностика" })).toBeVisible();
  expect(screen.queryByRole("tabpanel", { name: "Результат" })).not.toBeInTheDocument();

  await user.keyboard("{ArrowRight}");
  expect(screen.getByRole("tab", { name: "Библиотека" })).toHaveFocus();
  expect(screen.getByTestId("params")).toHaveTextContent("tab=library");
});

it("restores the tab from the URL and the library link opens the library tab", async () => {
  const user = userEvent.setup();
  mount("&tab=diagnostics");
  expect(await screen.findByRole("tab", { name: "Диагностика" })).toHaveAttribute("aria-selected", "true");
  await user.click(screen.getByRole("link", { name: /История спектров/ }));
  expect(screen.getByRole("tab", { name: "Библиотека" })).toHaveAttribute("aria-selected", "true");
});


it("warns that the recognizers are synthetic only for measured spectra", async () => {
  vi.spyOn(api, "spectrum").mockResolvedValue({ ...spectrum, origin: "uploaded" });
  mount();
  const note = await screen.findByRole("note");
  expect(note).toHaveTextContent("обучены на синтетике");
  expect(screen.getByRole("link", { name: "раздел «Измерения»" })).toHaveAttribute("href", "/measured");
  expect(screen.getByRole("link", { name: "«Сериях»" })).toHaveAttribute("href", "/series");
});

it("does not show the measured-spectrum warning for generated spectra", async () => {
  vi.spyOn(api, "spectrum").mockResolvedValue({ ...spectrum, origin: "generated" });
  mount();
  await screen.findByRole("tab", { name: "Результат" });
  expect(screen.queryByText(/обучены на синтетике/)).not.toBeInTheDocument();
});
