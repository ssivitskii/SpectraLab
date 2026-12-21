import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const files = (name: string) => fileURLToPath(new URL(`../../data/examples/${name}`, import.meta.url));

test("the example files show rejected shots and give the same elements on both pages", async ({ page }) => {
  await page.goto("/series");
  await page.locator("#series-file-input").setInputFiles(files("limestone_series.csv"));
  await page.getByRole("button", { name: "Анализировать серию", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Сводка качества серии" })).toBeVisible();
  // The four shots spoiled on purpose, and only they.
  const rejected = page.getByRole("row").filter({ hasText: "Отклонён" });
  await expect(rejected).toHaveCount(4);
  for (const [index, [shot, reason]] of [["12", "Нет сигнала"], ["21", "Слабый сигнал"], ["30", "Слабый сигнал"], ["39", "Не похож на остальные"]].entries())
    await expect(rejected.nth(index)).toHaveText(new RegExp(`^${shot}.*${reason}`));
  await page.getByRole("checkbox", { name: /стенд|прибор/i }).check();
  await page.getByRole("button", { name: "Распознать элементы", exact: true }).click();
  await expect(page.getByText("Mg, Ca, Fe", { exact: true })).toBeVisible();

  await page.goto("/measured");
  await page.getByLabel(/Файл спектра/).setInputFiles(files("limestone_mean.csv"));
  await page.getByRole("button", { name: /Подставить прибор/ }).click();
  await page.getByRole("checkbox", { name: /нанометр|нм/i }).check();
  await page.getByLabel(/Среда измерения шкалы/).selectOption("vacuum");
  await page.getByLabel(/Источник калибровки шкалы/).fill("ChemCam CCS");
  await page.getByLabel(/Рассчитать SHA-256/).setInputFiles(files("limestone_series.csv"));
  await expect(page.getByLabel(/SHA-256 источника шкалы/)).toHaveValue(/^[0-9a-f]{64}$/);
  await page.locator("#submit-measured-analysis").click();
  await expect(page).toHaveURL(/measured\?prediction=/);
  await expect(page.locator(".measured-summary")).toContainText("Mg, Ca, Fe");
});
