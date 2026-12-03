import { expect, test } from "@playwright/test";

test("the projector shows the selected measured peak, then returns focus without rerunning recognition", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  let predictions = 0;
  page.on("request", req => {
    if (req.method() === "POST" && req.url().endsWith("/predict")) predictions++;
  });
  await page.goto("/analysis");
  await page.getByRole("button", { name: "Открыть пример H · Na · Fe" }).click();
  const opener = page.getByRole("button", { name: "Режим показа" });
  await opener.click();
  const stage = page.getByRole("dialog");
  await expect(stage).toBeVisible();
  await expect(page).toHaveURL(/view=presentation/);
  expect(predictions).toBe(0);
  const completed = page.waitForResponse(res => res.url().endsWith("/predict") && res.ok());
  await stage.getByRole("button", { name: "Распознать элементы" }).click();
  const result = await (await completed).json() as {
    matched_reference_lines: {element: string; observed_peak_nm: number; wavelength_nm: number; delta_nm: number}[];
  };
  await expect(stage.getByLabel("Краткий результат распознавания").locator("strong")).toHaveText(["H", "Na", "Fe"]);
  const sodium = stage.getByRole("button", { name: "Показать пик Na" });
  await sodium.click();
  await expect(sodium).toHaveAttribute("aria-pressed", "true");
  const readout = stage.getByLabel("Пик Na", { exact: true });
  await expect(readout).toBeInViewport({ ratio: 1 });
  const nm = (value: number) => value.toLocaleString("ru", { minimumFractionDigits: 3, maximumFractionDigits: 4 }) + " нм";
  const values = await readout.locator("dd").allTextContents();
  expect(result.matched_reference_lines.some(line => line.element === "Na"
    && values[0] === nm(line.wavelength_nm) && values[1] === nm(line.observed_peak_nm)
    && values[2] === nm(line.delta_nm))).toBe(true);
  const axis = stage.locator(".xtitle");
  await expect(axis).toBeInViewport({ ratio: 1 });
  const range = () => stage.locator(".js-plotly-plot").evaluate(node =>
    (node as unknown as { _fullLayout: { xaxis: { range: [number, number] } } })._fullLayout.xaxis.range);
  await expect.poll(async () => (await range())[0]).toBeGreaterThan(580);
  await page.screenshot({path: info.outputPath("spectralab-sodium.png")});
  await stage.getByRole("button", { name: "Весь спектр" }).click();
  await expect.poll(async () => (await range())[0]).toBeLessThan(400);
  const method = stage.getByRole("link", { name: "Как работает метод builtin-nnls" });
  await expect(method).toBeInViewport({ ratio: 1 });
  await page.screenshot({path: info.outputPath("spectralab-overview.png")});
  await page.setViewportSize({ width: 1280, height: 640 });
  await expect(method).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 720 });
  await stage.getByRole("button", { name: "Изучить линии Fe" }).click();
  const lines = stage.getByRole("combobox", { name: "Выбрать линию Fe" });
  await expect.poll(() => lines.locator("option").count()).toBeGreaterThan(1);
  const next = await lines.inputValue() === "0" ? "1" : "0";
  const selectedReference = await lines.locator(`option[value="${next}"]`).innerText();
  await lines.selectOption(next);
  await expect(lines).toHaveValue(next);
  await expect(stage.getByLabel("Пик Fe", { exact: true }).locator("dd").first()).toHaveText(selectedReference);
  await page.keyboard.press("Escape");
  await expect(stage).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(page).not.toHaveURL(/view=presentation/);
  await expect(page.getByRole("button", { name: "Показать пик Fe" })).toHaveAttribute("aria-pressed", "true");
  await opener.click();
  await expect(stage.getByLabel("Пик Fe", { exact: true }).locator("dd").first()).toHaveText(selectedReference);
  await expect(page).toHaveURL(/[?&]prediction=[a-f0-9]{32}/);
  const restored = page.waitForResponse(response => response.request().method() === "GET" && /\/predictions\/[a-f0-9]{32}$/.test(response.url()));
  await page.reload();
  expect((await restored).ok()).toBe(true);
  await expect(stage.getByLabel("Краткий результат распознавания").locator("strong")).toHaveText(["H", "Na", "Fe"]);
  await expect(stage.getByLabel("Пик Fe", { exact: true }).locator("dd").first()).toHaveText(selectedReference);
  await method.click();
  await expect(page.getByRole("heading", {name: "Как работает анализ"})).toBeInViewport();
  await page.getByRole("link", {name: "Вернуться к анализу"}).click();
  await expect(stage.getByLabel("Пик Fe", { exact: true }).locator("dd").first()).toHaveText(selectedReference);
  await stage.getByRole("button", { name: "Выйти из показа" }).click();
  expect(predictions).toBe(1);
});

test("mobile presentation keeps the controls and sample within the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/analysis");
  await page.getByRole("button", { name: "Открыть пример H · Na · Fe" }).click();
  await page.getByRole("button", { name: "Распознать элементы" }).click();
  await page.getByRole("button", { name: "Показать пик H" }).click();
  await page.getByRole("button", { name: "Режим показа" }).click();
  const stage = page.getByRole("dialog");
  await expect(stage.getByLabel("Пик H", { exact: true })).toBeVisible();
  await expect(stage.getByRole("button", { name: "Выйти из показа" })).toBeInViewport();
  await expect(stage.getByRole("link", { name: "Как работает метод builtin-nnls" })).toBeInViewport({ ratio: 1 });
  expect(await stage.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await stage.getByRole("button", { name: "Выйти из показа" }).click();
  await page.getByRole("link", { name: "Оценки и пороги" }).click();
  await expect(page.getByRole("table", { name: "Оценки элементов и пороги модели" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
