import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("shot series: load demo, submit analysis, render QC diagnostics, export receipt and mobile layout", async ({
  page,
}) => {
  await page.goto("/series");

  // 1. Initial empty state check
  await expect(page.getByRole("heading", { name: "Серии выстрелов и контроль качества", exact: true })).toBeVisible();
  await expect(page.getByText("Серия выстрелов не загружена")).toBeVisible();
  const submitButton = page.getByRole("button", { name: "Анализировать серию", exact: true });
  await expect(submitButton).toBeDisabled();

  // 2. Click load demo button
  await page.getByRole("button", { name: /Демо-серия/ }).click();
  await expect(page.getByText(/Используется демо-набор/)).toBeVisible();
  await expect(submitButton).toBeEnabled();

  // 3. Submit analysis and wait for API response
  const pendingResponse = page.waitForResponse(
    (response) => response.url().includes("/api/v1/series/analyze") && response.request().method() === "POST"
  );
  await submitButton.click();

  const response = await pendingResponse;
  expect(response.status()).toBe(200);
  const data = await response.json();
  expect(data.status).toBe("completed");
  expect(data.shot_count).toBe(4);
  expect(data.accepted_shot_count).toBeGreaterThanOrEqual(2);

  // 4. Results check
  await expect(page.getByRole("heading", { name: "Сводка качества серии", exact: true })).toBeVisible();
  await expect(page.getByText("Успешно агрегирована", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Диагностика каждого выстрела серии", exact: true })).toBeVisible();

  // 5. Test downloading receipt.json
  const pendingDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: /Скачать receipt.json/ }).click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toBe("receipt.json");
  const payload = await readFile((await download.path())!);
  const receipt = JSON.parse(payload.toString("utf8"));
  expect(receipt.series_id).toBe(data.series_id);
  expect(receipt.status).toBe("completed");

  // 6. Mobile layout responsiveness check
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await expect(page.getByRole("button", { name: /Скачать receipt.json/ })).toBeVisible();
});

test("the bundled real measurement goes from one click to elements and oxides beside the certified composition", async ({ page }) => {
  await page.goto("/series");
  await page.getByRole("button", { name: "Реальный образец", exact: true }).click();
  await expect(page.getByTestId("real-sample-note")).toContainText("SaA1");
  await expect(page.getByRole("row", { name: /#6 .*Принят/ })).toBeVisible();

  // The relief draws the same file, names the shot under the pointer and turns with the keyboard.
  await page.getByRole("button", { name: "3D-рельеф" }).click();
  const relief = page.getByRole("img", { name: /Трёхмерный рельеф серии: выстрелов 50/ });
  await expect(relief).toBeVisible();
  await expect(page.getByText(/Участок 240,8–242,3 нм не показан/)).toBeVisible();
  const box = (await relief.boundingBox())!;
  await expect(async () => {
    await relief.hover({ position: { x: box.width * 0.45, y: box.height * 0.62 } });
    await expect(page.getByText(/^Выстрел №\d+$/)).toBeVisible({ timeout: 500 });
  }).toPass();
  const before = await relief.screenshot();
  await relief.press("ArrowLeft");
  await expect(page.getByText(/^Выстрел №\d+$/)).toHaveCount(0);
  await expect.poll(async () => (await relief.screenshot()).equals(before)).toBe(false);

  // The instrument is already recorded, so the profile runs without a second confirmation.
  await page.getByRole("button", { name: "Распознать элементы", exact: true }).click();
  await expect(page.getByText("Na, Mg, Ca, Fe", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Состав оксидов", exact: true }).click();
  for (const [oxide, certified] of [["FeOT", "9.99"], ["MgO", "10.42"], ["CaO", "10.25"], ["TiO2", "0.83"], ["SiO2", "45.99"], ["Al2O3", "12.76"]]) {
    await expect(page.getByTestId(`oxide-card-${oxide}`)).toContainText(`Паспорт: ${certified} wt%, внутри интервала`);
  }
  // Same estimate as in the published check of this standard.
  await expect(page.getByTestId("oxide-card-MgO")).toContainText("9.84 wt%");
  // At 99% the model gives no estimate; the certified value must stay visible.
  await page.getByTestId("confidence-select").selectOption("0.99");
  await expect(page.getByTestId("oxide-card-MgO")).toContainText("Паспорт: 10.42 wt%");
  await expect(page.getByTestId("oxide-card-MgO")).not.toContainText("9.84 wt%");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("two air series retain their own signal and selected transfer in exported dossiers", async ({ page, request }) => {
  const series = [];
  for (const scale of [1, 3]) {
    const rows = ["# NSHOTS = 2", "# wave,shot1,shot2,median,mean"];
    for (let i = 0; i <= 100; i++) {
      const value = scale * (i + 1);
      rows.push([(700 + i / 10).toFixed(1), value, value, value, value].join(","));
    }
    const response = await request.post("/api/v1/series/analyze", {data: {
      csv_content: rows.join("\n"), metadata: {axis: {medium: "air"}},
      discard_first_shots: 0, min_snr: 0,
    }});
    expect(response.ok()).toBe(true);
    series.push(await response.json());
  }
  const hashes = new Set();
  for (const [i, record] of series.entries()) {
    const prediction = page.waitForResponse(res => res.url().endsWith("/quantitative/predict") &&
      res.request().postDataJSON().medium === "air" &&
      res.request().postDataJSON().intensity?.[0] === record.aggregate[0].intensity);
    if (i === 0) await page.goto(`/series?series=${record.series_id}`);
    else await page.locator(`a[href="/series?series=${record.series_id}"]`).filter({hasText:"Открыть"}).click();
    await page.getByRole("button", {name: "Состав оксидов", exact: true}).click();
    expect((await prediction).ok()).toBe(true);
    const correction = page.waitForResponse(res => res.url().endsWith("/transfer/apply") &&
      res.request().postDataJSON().profile_id === "chemcam_pds_v1");
    const correctedPrediction = page.waitForResponse(res => res.url().endsWith("/quantitative/predict") &&
      res.request().postDataJSON().medium === "vacuum");
    await page.getByRole("button", {name: "Калибровочный перенос", exact: true}).click();
    await page.getByTestId("transfer-profile-select").selectOption("chemcam_pds_v1");
    const corrected = await (await correction).json();
    await page.getByRole("button", {name: "Состав оксидов", exact: true}).click();
    const correctedReply = await correctedPrediction;
    expect(correctedReply.request().postDataJSON().wavelength_nm).toEqual(corrected.wavelength_nm);
    expect(correctedReply.request().postDataJSON().intensity).toEqual(corrected.intensity);
    const intervalChange = page.waitForResponse(res => res.url().endsWith("/quantitative/predict") &&
      res.request().postDataJSON().confidence_level === 0.9);
    await page.getByTestId("confidence-select").selectOption("0.9");
    const selectedAssay = await (await intervalChange).json();
    await page.getByTestId("generate-dossier-btn").click();
    const download = page.waitForEvent("download");
    await page.getByRole("link", {name:"JSON",exact:true}).click();
    const report = JSON.parse(await readFile((await (await download).path())!, "utf8"));
    expect(report.provenance).toMatchObject({
      series_id:record.series_id, input_sha256:record.measurement.input_sha256,
      input_medium:"air", processed_medium:"vacuum", transfer_profile_id:"chemcam_pds_v1",
      accepted_shot_numbers:[1,2],
    });
    expect(report.quantitative).toEqual(selectedAssay);
    expect(report.quantitative.confidence_level).toBe(0.9);
    expect(report.quantitative.total_detected_mass_wt_percent).toBeNull();
    for (const p of report.quantitative.predictions) expect(p.status).toBe("not_covered");
    hashes.add(report.sha256);
    await page.getByRole("button", {name:"Закрыть",exact:true}).click();
  }
  expect(hashes.size).toBe(2);
});
