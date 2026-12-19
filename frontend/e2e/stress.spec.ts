import { expect, test } from "@playwright/test";

test("a visitor breaks the models with the sliders and repairs the spectrum", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/analysis");
  await page.getByRole("link", { name: "Сломать модель" }).click();
  await expect(page.getByRole("heading", { name: "Сломай модель" })).toBeVisible();

  const templates = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Шаблоны", exact: true }) });
  await expect(templates.getByText("Верно", { exact: true })).toBeVisible();
  const shift = page.getByRole("slider", { name: "Сдвиг шкалы" });
  await shift.focus();
  for (let step = 0; step < 6; step += 1) await shift.press("ArrowRight");
  await expect(page).toHaveURL(/shift=6/);
  await expect(templates.getByText("Ошиблась")).toBeVisible();
  await expect(templates).toContainText("0% верных ответов");
  await page.screenshot({ path: info.outputPath("broken.png"), fullPage: true });

  // A shared address opens the same conditions.
  await page.reload();
  await expect(templates.getByText("Ошиблась")).toBeVisible();
  // The menu opens a fresh page.
  await page.getByRole("link", { name: /Сломай модель/ }).click();
  await expect(shift).toHaveValue("0");
  await expect(page).not.toHaveURL(/shift=/);
  await page.goBack();
  await expect(shift).toHaveValue("6");
  await page.getByRole("button", { name: "Починить" }).click();
  await expect(templates.getByText("Верно", { exact: true })).toBeVisible();
  await expect(page).not.toHaveURL(/shift=/);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
