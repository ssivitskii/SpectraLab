import { expect, test } from "@playwright/test";
import { steps } from "../src/lib/show";

test("the talk opens full screen and a remote turns every step", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  // Finished frames: the software renderer of the test machine is too slow for the motion.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/analysis");
  // Wi-Fi drops in the hall: the local server still answers, so no scene may wait for the network.
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await page.getByRole("link", { name: "Презентация проекта" }).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);

  for (const [index, step] of steps.entries()) {
    await expect(page.getByRole("heading", { level: 1, name: step.title })).toBeVisible();
    await expect(page.locator(".loading-state")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.locator(".show .notice")).toHaveCount(0);
    // Nothing is cut off or hidden under the words on the smallest projector.
    const hidden = await page.locator(".show-scene").evaluate((scene) => scene.scrollHeight - scene.clientHeight);
    expect.soft(hidden, step.title).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath(`step-${index + 1}.png`) });
    // The remote stops at the questions; the reserve opens from its part.
    const next = steps[index + 1];
    if (next?.extra && !step.extra) await page.getByRole("button", { name: "Запас" }).click();
    else if (next) await page.keyboard.press("PageDown");
  }

  // A reload keeps the place; the first Esc leaves the full screen, the second one the talk.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "На весь экран" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: steps.at(-1)!.title })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/analysis$/);
  expect(errors).toEqual([]);
});
