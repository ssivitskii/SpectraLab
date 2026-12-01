import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Prediction } from "../src/api/client";

test("the guide explains a saved decision and returns to the same prediction", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  let runs = 0;
  page.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/predict")) runs++; });
  await page.goto("/analysis");
  await page.getByRole("button", { name: "Открыть пример H · Na · Fe" }).click();
  const completed = page.waitForResponse(res => res.url().endsWith("/predict") && res.ok());
  await page.getByRole("button", { name: "Распознать элементы" }).click();
  const result: Prediction = await (await completed).json();
  const panel = page.getByRole("region", { name: "Результат распознавания", exact: true });
  await panel.getByText("Как модель приняла решение", { exact: true }).click();
  await panel.getByRole("combobox", { name: "Элемент для разбора" }).selectOption("Na");
  const sodium = result.scores.find(row => row.element === "Na")!;
  const values = panel.getByLabel("Решение для Na").locator("dd");
  const format = new Intl.NumberFormat("ru", { maximumSignificantDigits: 5 });
  await expect(values).toHaveText([format.format(sodium.value), format.format(result.thresholds.Na),
    result.detected_elements.includes("Na") ? "Обнаружен" : "Не обнаружен"]);
  await panel.getByRole("link", { name: "Признаки и устройство модели" }).click();
  await expect(page.getByRole("heading", { name: "Как работает анализ" })).toBeInViewport();
  await expect(page.getByRole("combobox", { name: "Модель распознавания" })).toHaveValue(result.model_id);
  await page.getByRole("combobox", { name: "Модель распознавания" }).selectOption("line-logistic");
  await page.getByRole("link", { name: "Вернуться к анализу" }).click();
  await expect(page).toHaveURL(new RegExp(`prediction=${result.prediction_id}.*#recognition-results$`));
  await expect(panel.getByRole("heading", { name: "Оценки и пороги" })).toBeInViewport();
  expect(runs).toBe(1);
});

test("line feature windows and benchmark report work on a shared mobile guide", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/methods?model=archive-custom");
  const guide = page.getByRole("region", { name: "Описание модели" });
  await expect(guide.getByRole("heading", { name: "Описание модели отсутствует" })).toBeVisible();
  const picker = page.getByRole("combobox", { name: "Модель распознавания" });
  await picker.selectOption("line-logistic");
  await page.reload();
  await expect(picker).toHaveValue("line-logistic");
  const example = page.getByRole("region", { name: "Пример расчёта признаков" });
  await expect(example.locator("dd")).toHaveText(["0,886", "0,691"]);
  await example.getByRole("button", { name: "±1,2 нм" }).click();
  await expect(example.locator("dd")).toHaveText(["0,768", "0,23"]);
  await example.getByText("Значения на входе масштабирования", { exact: true }).click();
  await expect(example.getByText("3,425", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByText("Условия эксперимента и данные", { exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("link", { name: /Скачать данные эксперимента/ }).click();
  const downloaded = await pending;
  expect(downloaded.suggestedFilename()).toBe("line_classifier_v1_summary.json");
  const report = JSON.parse(await readFile((await downloaded.path())!, "utf8")) as {
    series: { aggregates: { factor: string; value: number; model_id: string; metrics: { micro_f1: { mean: number } } }[] }[];
  };
  const benchmark = page.getByLabel("Средний micro-F1 при сдвиге 0,75 нм");
  for (const id of ["line-logistic", "logistic-ovr"]) {
    const row = report.series.flatMap(s => s.aggregates).find(r =>
      r.factor === "calibration_shift_nm" && r.value === 0.75 && r.model_id === id)!;
    await expect(benchmark.getByText(row.metrics.micro_f1.mean.toFixed(3).replace(".", ","))).toBeVisible();
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await example.screenshot({path: info.outputPath("feature-windows.png")});
});
