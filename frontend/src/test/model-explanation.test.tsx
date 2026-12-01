import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { expect, it } from "vitest";
import type { Prediction } from "../api/client";
import { ModelExplanation } from "../components/ModelExplanation";
import { prediction } from "./fixtures";

function ReturnAddress() {
  return <p>{useLocation().state?.returnTo}</p>;
}

function renderResult(result: Prediction, url = "/analysis") {
  render(<MemoryRouter initialEntries={[url]}>
    <Routes>
      <Route path="/analysis" element={<ModelExplanation result={result} />} />
      <Route path="/methods" element={<ReturnAddress />} />
    </Routes>
  </MemoryRouter>);
  return userEvent.setup();
}

it("includes a score at its exact threshold and distinguishes close numbers on opposite sides", async () => {
  const user = renderResult({
    ...prediction, model_origin: "built-in deterministic reference baseline",
    scores: [{ element: "H", value: 0.19999999 }, { element: "Na", value: 0.2 }],
    thresholds: { H: 0.2, Na: 0.2 }, detected_elements: ["Na"],
    matched_reference_lines: [
      { element: "Na", wavelength_nm: 589.59, observed_peak_nm: 589.6, delta_nm: 0.01, kind: "observed", relative_intensity: 80 },
      { element: "Na", wavelength_nm: 589, observed_peak_nm: 589, delta_nm: 0, kind: "observed", relative_intensity: 100 },
    ],
  });
  await user.click(screen.getByText("Как модель приняла решение"));
  const picker = screen.getByRole("combobox", { name: "Элемент для разбора" });
  expect(picker).toHaveValue("Na");
  expect(screen.getByText(/Оценка равна порогу/)).toBeVisible();
  expect(screen.getByText(/линия 589,000 нм и пик 589,000 нм/)).toBeVisible();
  await user.selectOptions(picker, "H");
  expect(screen.queryByText("Проверка по справочнику.")).not.toBeInTheDocument();
  const reading = within(screen.getByLabelText("Решение для H"));
  expect(reading.getByText("Не обнаружен")).toBeVisible();
  expect(reading.getByText("0,19999999")).toBeVisible();
  expect(reading.getByText("0,2")).toBeVisible();
});

it("keeps historical decisions and does not invent a missing threshold or feature set", async () => {
  const user = renderResult({
    ...prediction, model_version: "older", model_id: "custom-forest", score_kind: "old_vote",
    thresholds: {}, detected_elements: ["H"],
  });
  await user.click(screen.getByText("Как модель приняла решение"));
  expect(screen.getByText("Обнаружен")).toBeVisible();
  expect(screen.getByText(/недостаточно чисел/)).toBeVisible();
  expect(screen.getByText(/Описание входных признаков для этой версии модели отсутствует/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Справочник моделей" })).toHaveAttribute("href", "/methods?model=custom-forest");
});

it("returns to the selected saved result if the analysis compared multiple models", async () => {
  const spectrumId = "a".repeat(32);
  const first = "b".repeat(32), second = "c".repeat(32);
  const user = renderResult({
    ...prediction, model_origin: "built-in deterministic reference baseline", prediction_id: second, spectrum_id: spectrumId,
  }, `/analysis?spectrum=${spectrumId}&prediction=${first}&peak=H&line=0`);
  await user.click(screen.getByText("Как модель приняла решение"));
  await user.click(screen.getByRole("link", { name: "Признаки и устройство модели" }));
  expect(screen.getByText(`/analysis?spectrum=${spectrumId}&prediction=${second}#recognition-results`)).toBeVisible();
});
