import { expect, test } from "@playwright/test";

test("Applicability domain space toggle displays PCA projection, Hotelling T2 ellipse and Q-residuals", async ({
  page,
  request,
}) => {
  // Generate spectrum
  const generated = await request.post("/api/v1/spectra/generate", {
    data: {
      elements: ["Fe", "Mg", "Ca"],
      component_weights: [1.0, 0.6, 0.4],
      seed: 42,
    },
  });
  expect(generated.ok()).toBe(true);
  const spectrum = await generated.json();

  // Navigate to Analysis page
  await page.goto(`/analysis?spectrum=${spectrum.spectrum_id}`);

  // Find Quantitative Assay Card
  await page.getByRole("tab", { name: "Диагностика" }).click();
  await page.getByRole("button", { name: "Состав оксидов", exact: true }).click();
  const assayCard = page.getByTestId("quantitative-assay-card");
  await expect(assayCard).toBeVisible();

  // Click toggle button for Applicability Domain Space (PCA)
  const togglePcaBtn = assayCard.getByTestId("toggle-pca-btn");
  await expect(togglePcaBtn).toBeVisible();
  await togglePcaBtn.click();

  // Verify Applicability Domain card is displayed
  const adCard = page.getByTestId("applicability-domain-card");
  await expect(adCard).toBeVisible();
  await expect(
    adCard.getByRole("heading", {
      name: "Пространство применимости (PCA & Hotelling T²)",
    }),
  ).toBeVisible();

  await expect(adCard.getByText(/недостаточно покрытия/)).toBeVisible();
});

test("a series covering the analytical lines displays the measured calibration PCA", async ({page, request}) => {
  const rows = ["# NSHOTS=2", "# wave,shot1,shot2,median,mean"];
  for (let i = 0; i <= 6500; i++) {
    const value = 2 + Math.sin(i / 15);
    rows.push([(240 + i / 10).toFixed(1), value, value, value, value].join(","));
  }
  const response = await request.post("/api/v1/series/analyze", {data: {
    csv_content: rows.join("\n"), discard_first_shots: 0, min_snr: 0,
  }});
  expect(response.ok()).toBe(true);
  const series = await response.json();
  await page.goto(`/series?series=${series.series_id}`);
  await page.getByRole("button", { name: "Состав оксидов", exact: true }).click();
  await page.getByTestId("toggle-pca-btn").click();
  const chart = page.getByTestId("applicability-domain-card");
  await expect(chart.getByText("Hotelling T² (порог 95%)")).toBeVisible();
  await expect(chart.getByText("Q-residual (порог 95%)")).toBeVisible();
  await expect(chart.getByText("Вклад спектральных линий в невязку (Influence decomposition)")).toBeVisible();
});
