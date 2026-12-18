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

test("the assay check shows every verdict and the standards behind it", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/methods#assay-check");
  const section = page.getByRole("region", { name: "Проверка оценок состава" });
  await expect(section.getByRole("heading", { name: "Проверка оценок состава" })).toBeInViewport();
  await expect(section.locator(".js-plotly-plot .scatterlayer .trace").nth(1).locator(".point")).toHaveCount(59);
  await section.getByRole("button", { name: /^SiO₂/ }).click();
  await expect(section.getByRole("heading", { name: "SiO₂: результат не подтверждён" })).toBeVisible();
  await expect(section.locator(".js-plotly-plot .scatterlayer .trace").nth(1).locator(".point")).toHaveCount(55);
  await section.screenshot({ path: info.outputPath("assay-check.png") });
  await section.getByText("Границы проверки и данные", { exact: true }).click();
  await expect(section.locator("tbody tr")).toHaveCount(71);
  await expect(section.getByRole("cell", { name: "нет ответа" })).toHaveCount(16);
  // Choosing a model drops the hash; the page must not jump to the top.
  const picker = page.getByRole("combobox", { name: "Модель распознавания" });
  await picker.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  await picker.selectOption("logistic-ovr");
  await expect(page).toHaveURL(/model=logistic-ovr/);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the LIBS scene plays from the start screen and is stepped through on the full screen", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto("/analysis");
  await page.getByRole("link", { name: "Как получают спектр" }).click();
  const scene = page.locator("#libs");
  const step = scene.locator("[aria-current=step]");
  await expect(scene.getByRole("img", { name: /Схема: лазер/ })).toBeInViewport();
  await expect(step).toContainText("4. Элементы", { timeout: 20_000 });

  await scene.getByRole("button", { name: "На весь экран" }).click();
  await expect(step).toContainText("1. Импульс");
  await page.keyboard.press("PageDown");
  await page.keyboard.press("PageDown");
  await expect(step).toContainText("3. Разложение света");
  await page.evaluate(() => document.exitFullscreen());

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test("a result shows how the model assembled the spectrum", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/analysis");
  await page.getByRole("button", { name: "Открыть пример H · Na · Fe" }).click();
  await page.getByRole("button", { name: "Распознать элементы" }).click();
  await page.getByRole("button", { name: "Показать, как модель собрала спектр" }).click();
  const image = page.getByRole("img", { name: "Сборка спектра из шаблонов: Fe, H, Na. Совпадение 87%." });
  await expect(image).toBeInViewport({ ratio: 0.9 });
  const steps = page.locator(".staged-scene-steps");
  const step = steps.locator("[aria-current=step]");
  await expect(step).toContainText("5. Остаток", { timeout: 25_000 });
  await expect(step).toContainText("гелий (меньше 0,01), магний (0,00), кальций (0,00)");

  // The same score as in the table of decisions.
  const row = page.getByRole("table", { name: "Оценки элементов и пороги модели" }).getByRole("row", { name: /^Na/ });
  const score = Number(/0\.\d{4}/.exec(await row.innerText())![0]);
  await expect(steps).toContainText(`оценка ${score.toFixed(2).replace(".", ",")}`);

  await page.keyboard.press("ArrowLeft");
  await expect(step).toContainText("4. Na · Натрий");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator(".staged-scene").screenshot({ path: info.outputPath("assembly-mobile.png") });

  expect(errors).toEqual([]);
});
