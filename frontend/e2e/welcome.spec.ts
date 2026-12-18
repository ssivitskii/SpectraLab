import { expect, test } from "@playwright/test";

test("a newcomer is led from the start screen to a result", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/analysis");
  const step = page.getByRole("list", { name: "Шаги анализа" }).locator("[aria-current=step]");
  await expect(step).toHaveText(/Спектр$/);
  await expect(page.getByRole("button", { name: "Распознать элементы" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("start.png"), fullPage: true });

  // Every section is in the menu; the research ones open on demand.
  const menu = page.getByRole("navigation", { name: "Основная навигация" });
  await expect(menu.getByRole("link")).toHaveCount(7);
  await menu.getByText("Для исследователя").click();
  await menu.getByRole("link", { name: /Состояние системы/ }).press("Enter");
  await expect(menu.getByRole("link", { name: /Состояние системы/ })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Состояние системы" })).toBeVisible();
  await expect(menu.getByRole("link", { name: /Состояние системы/ })).toBeVisible();
  await menu.getByRole("link", { name: /Анализ спектра/ }).click();

  await page.getByRole("button", { name: "Открыть пример H · Na · Fe" }).click();
  await expect(page.getByText("Спектр готов. Нажмите «Распознать элементы».")).toBeVisible();
  await page.getByRole("button", { name: "Распознать элементы" }).click();
  await expect(page.getByText(/^Найдено: .*H.* Нажмите на символ/)).toBeVisible();
  await expect(step).toHaveText(/Результат$/);
});

test("the 3D flight opens over the page, is stepped through and closed", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  // Finished frames: the software renderer of the test machine is too slow for the motion.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/analysis");
  const opener = page.getByRole("button", { name: "Полёт в плазму" });
  await opener.click();
  const flight = page.getByRole("dialog", { name: "Полёт в плазму" });
  await expect(flight.getByRole("img", { name: /Трёхмерная сцена: Спектр/ })).toBeVisible({ timeout: 30_000 });
  // The browser refuses full screen for the dialog itself, and that failure is silent.
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className)).toBe("flight-screen");
  await flight.getByRole("button", { name: "Образец" }).click();
  await expect(flight.getByText("O 61%")).toBeVisible();
  await page.keyboard.press("PageDown");
  await expect(flight.getByRole("heading", { name: "Атом" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("atom.png") });
  await page.keyboard.press("Escape");
  await expect(flight).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(opener).toBeFocused();
  expect(errors).toEqual([]);
});
