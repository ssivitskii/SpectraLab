import { expect, test } from "@playwright/test";

test("Self-absorption and CF-LIBS card displays doublet optical depth and CF-LIBS elemental inversion", async ({
  page,
  request,
}) => {
  // Generate spectrum with Mg and Ca
  const generated = await request.post("/api/v1/spectra/generate", {
    data: {
      elements: ["Mg", "Ca"],
      component_weights: [1.0, 0.8],
      seed: 42,
    },
  });
  expect(generated.ok()).toBe(true);
  const spectrum = await generated.json();

  // Navigate to Analysis page with the generated spectrum
  await page.goto(`/analysis?spectrum=${spectrum.spectrum_id}`);

  // Self-Absorption Card should be visible
  await page.getByRole("tab", { name: "Диагностика" }).click();
  await page.getByRole("button", { name: "Самопоглощение", exact: true }).click();
  const card = page.getByTestId("self-absorption-card");
  await expect(card).toBeVisible();
  await expect(
    card.getByRole("heading", {
      name: "Оптическая толщина и CF-LIBS (LTE)",
    }),
  ).toBeVisible();

  // Wait for doublet results to appear
  await expect(card.getByText(/Mg II 279.64 \/ 280.35/)).toBeVisible();
  await expect(card.getByText(/Ca II 393.48 \/ 396.96/)).toBeVisible();

  // CF-LIBS section
  await expect(
    card.getByText("Бескалибровочный элементный состав (CF-LIBS)"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Плазма", exact: true }).click();
  const plasma = page.getByTestId("plasma-diagnostics-card");
  const response = page.waitForResponse(res => res.url().endsWith("/plasma/cf-libs")
    && res.request().postDataJSON()?.element === "Ti");
  await plasma.getByRole("button", { name: "Ti I" }).click();
  await page.getByRole("button", { name: "Самопоглощение", exact: true }).click();
  const cf = await (await response).json();
  expect(cf.temperature_element).toBe("Ti");
  expect(cf.temperature_source).toBe("boltzmann");
  if (cf.status !== "estimated") await expect(card.getByText(cf.summary)).toBeVisible();

  // Click details toggle button
  const detailsBtn = card.getByRole("button", { name: "Подробнее" });
  if (await detailsBtn.isVisible()) {
    await detailsBtn.click();
    await expect(card.getByText("Скрыть детали")).toBeVisible();
  }
});


test("demonstration spectrum runs recognition and reports the measured sodium ratio without a correction", async ({ page }) => {
  const computations: string[] = [];
  page.on("request", req => {
    if (req.method() === "POST" && /\/(plasma|quantitative|transfer)\//.test(req.url())) computations.push(req.url());
  });
  await page.goto("/analysis");
  await page.getByRole("button", { name: "Открыть пример H · Na · Fe" }).click();
  await page.getByRole("button", { name: "Распознать элементы" }).click();
  const outcome = page.getByLabel("Краткий результат распознавания");
  await expect(outcome.locator("strong")).toHaveText(["H", "Na", "Fe"]);
  expect(computations).toEqual([]);
  await outcome.getByRole("link", { name: "Оценки и пороги" }).click();
  await expect(page.getByRole("region", { name: "Результат распознавания", exact: true })).toBeInViewport();
  await page.getByRole("tab", { name: "Диагностика" }).click();
  await page.getByRole("button", { name: "Самопоглощение", exact: true }).click();
  const sodium = page.getByRole("article").filter({ hasText: "Na I 589.16" });
  await expect(sodium.getByText("Отношение вне модели")).toBeVisible();
  await expect(sodium.getByText("0.48", { exact: true })).toBeVisible();
  await expect(sodium.getByText("Поправка I → I₀")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sodium).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
