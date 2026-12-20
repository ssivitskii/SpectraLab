import { expect, test } from "@playwright/test";

test("a visitor heats the plasma and the light moves from sodium atoms to calcium ions", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/analysis");
  await page.getByRole("link", { name: "Нагреть плазму" }).click();
  await expect(page.getByRole("heading", { name: "Нагрей плазму" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ярче всего светит атом Na, 589 нм" })).toBeVisible();

  const slider = page.getByRole("slider", { name: "Температура" });
  await page.getByRole("button", { name: "Нагреть" }).click();
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(4500);
  await page.getByRole("button", { name: "Остановить" }).click();
  const stopped = await slider.inputValue();
  await page.waitForTimeout(400);
  await expect(slider).toHaveValue(stopped);

  await slider.fill("11000");
  await expect(page.getByRole("heading", { name: "Ярче всего светит ион Ca⁺, 393 нм" })).toBeVisible();
  expect(Number(await page.getByTestId("heat-lost").innerText())).toBeGreaterThan(90);
  await page.screenshot({ path: info.outputPath("hot.png"), fullPage: true });
  await page.getByRole("button", { name: /^Na, 589 нм/ }).click();
  await expect(slider).toHaveValue("6000");

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
