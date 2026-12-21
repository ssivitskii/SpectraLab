import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { batchExample } from "../src/lib/realSample";
import { steps } from "../src/lib/show";
import { noises, samples, shifts, stressPath } from "../src/lib/stress";

type Body = Record<string, unknown>;
type Saved = { status: number; type: string; body: string };

const output = join(import.meta.dirname, "../dist-demo/demo");
const API = "/api/v1";
const elements = ["auto", "Fe", "Ti", "Mg", "Ca"];
const widths = [0.05, 0.1, 0.2];
const confidences = [0.9, 0.95, 0.99];

const settled = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".loading-state")).toHaveCount(0);
};

/** Opens every diagnostics section, all transfer profiles and the dossier for the current spectrum. */
async function diagnostics(page: Page, { transfer = true } = {}) {
  const panel = page.getByRole("region", { name: "Диагностика спектра" });
  const section = async (name: string) => {
    const button = panel.getByRole("button", { name, exact: true });
    if (await button.getAttribute("aria-expanded") !== "true") await button.click();
    await settled(page);
  };
  const tour = async () => {
    await section("Плазма");
    await section("Самопоглощение");
    await section("Состав оксидов");
    const space = page.getByRole("button", { name: "Сравнить с калибровкой" });
    if (await space.count()) await space.click();
    await settled(page);
    await page.getByTestId("generate-dossier-btn").click();
    const dossier = page.getByTestId("dossier-modal");
    for (const link of [/JSON/, /Линии CSV/, /Печать/]) {
      const file = page.waitForEvent("download");
      await dossier.getByRole("link", { name: link }).click();
      await file;
    }
    await dossier.getByRole("button", { name: "Закрыть" }).click();
  };
  await tour();
  if (!transfer) return;
  await section("Калибровочный перенос");
  const select = page.getByTestId("transfer-profile-select");
  const profiles = await select.locator("option").evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value));
  for (const profile of profiles.filter((id) => id !== "identity")) {
    await section("Калибровочный перенос");
    await select.selectOption(profile);
    await settled(page);
    await tour();
  }
  await section("Калибровочный перенос");
  await select.selectOption("identity");
  await settled(page);
}

const exported = async (page: Page, name: RegExp | string) => {
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name }).first().click();
  await file;
};

/** The same walk records the answers and later proves that the static site has all of them. */
async function walk(page: Page) {
  // Recognition with every ready model.
  await page.goto("./");
  await page.getByRole("button", { name: "Открыть пример H · Na · Fe" }).click();
  // The controls are redrawn when the spectrum arrives, which closes the settings.
  await expect(page).toHaveURL(/spectrum=[a-f0-9]{32}/);
  await expect(page.getByRole("button", { name: "Распознать элементы" })).toBeEnabled();
  await settled(page);
  await page.locator("summary", { hasText: "Настройки модели" }).click();
  const method = page.getByRole("combobox", { name: "Метод распознавания" });
  const models = await method.locator("option:not([disabled])").evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value));
  expect(models).toEqual(expect.arrayContaining(["builtin-nnls", "line-logistic", "line-logistic-robust"]));
  for (const model of [...models.filter((id) => id !== "builtin-nnls"), "builtin-nnls"]) {
    await method.selectOption(model);
    await page.getByRole("button", { name: "Распознать элементы" }).click();
    await expect(page).toHaveURL(/prediction=[a-f0-9]{32}/);
    await expect(page.getByRole("table", { name: "Оценки элементов и пороги модели" })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Показать пик Na" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("table", { name: "Оценки элементов и пороги модели" })).toBeVisible();
  await page.getByRole("button", { name: "Показать, как модель собрала спектр" }).click();
  await expect(page.getByRole("img", { name: /Сборка спектра из шаблонов/ })).toBeVisible();
  await page.getByRole("tab", { name: "Диагностика" }).click();
  await diagnostics(page);

  await page.goto("compare");
  await page.getByRole("button", { name: "Открыть пример со сдвигом" }).click();
  await expect(page.getByRole("button", { name: "Скачать сравнение" })).toBeVisible();

  await page.goto("stress");
  await expect(page.getByText(/^6 из 6/)).toBeVisible();
  await page.getByRole("slider", { name: "Сдвиг шкалы" }).fill("10");
  await page.getByRole("slider", { name: "Шум" }).fill("5");
  await expect(page.getByText(/^0 из 6/)).toBeVisible();
  await page.getByRole("button", { name: "He · Na · Ca" }).click();
  await settled(page);

  await page.goto("heat");
  await page.getByRole("slider", { name: "Температура" }).fill("11000");
  await expect(page.getByRole("heading", { name: /Ярче всего светит ион Ca/ })).toBeVisible();

  // Finished frames: the build machine draws 3D without a video card. The requests are the same.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("show");
  for (const [index, step] of steps.entries()) {
    if (step.extra && !steps[index - 1].extra) await page.getByRole("button", { name: "Запас" }).click();
    await expect(page.getByRole("heading", { level: 1, name: step.title })).toBeVisible();
    await settled(page);
    await expect(page.locator(".notice.error, .notice-error")).toHaveCount(0);
    await page.keyboard.press("PageDown");
  }
  await page.emulateMedia({ reducedMotion: null });

  await page.goto("generator");
  for (const element of ["Mg", "Ca"]) await page.getByRole("button", { name: new RegExp(`^${element} · `) }).click();
  await page.getByRole("button", { name: "Сгенерировать спектр" }).click();
  await exported(page, "Скачать CSV");

  // Real ChemCam measurement with certified composition.
  await page.goto("series");
  await page.getByRole("button", { name: "Реальный образец", exact: true }).click();
  await expect(page.getByTestId("real-sample-note")).toContainText("SaA1");
  await page.getByRole("button", { name: "Распознать элементы", exact: true }).click();
  await expect(page.getByText("Na, Mg, Ca, Fe", { exact: true })).toBeVisible();
  for (const file of ["receipt.json", "aggregate.csv", "dispersion.csv", "metadata.json"]) await exported(page, new RegExp(file));
  await diagnostics(page);
  await page.getByRole("button", { name: "Состав оксидов", exact: true }).click();
  await expect(page.getByTestId("oxide-card-MgO")).toContainText("Паспорт: 10.42 мас.%, внутри интервала");
  const full = page.locator('a[href*="/measured?prediction="]');
  await full.click();
  for (const format of ["JSON", "CSV", "ZIP"]) await exported(page, `Экспорт ${format}`);

  await page.goto("series");
  await page.getByRole("button", { name: "Демо-серия" }).click();
  await page.getByRole("button", { name: "Анализировать серию", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Сводка качества серии" })).toBeVisible();
  for (const file of ["receipt.json", "aggregate.csv", "dispersion.csv", "metadata.json"]) await exported(page, new RegExp(file));
  // Eleven points: too few for the transfer.
  await diagnostics(page, { transfer: false });

  await page.goto("experiments");
  await page.locator(".run-choice").first().click();
  await settled(page);
  await page.getByRole("tab", { name: /Фоновые/ }).click();
  await settled(page);

  await page.goto("measured");
  await page.getByRole("button", { name: "Реальный образец" }).click();
  await expect(page).toHaveURL(/measured\?prediction=/);
  // After a reload the result can only come from the saved answer, so that one is recorded too.
  await page.reload();
  await expect(page.getByTestId("measured-sample-note")).toContainText("SaA1");

  // The files for uploading by hand, filled in as docs/local_runtime.md says: another file name or metadata is another request.
  const example = (name: string) => fileURLToPath(new URL(`../../data/examples/${name}`, import.meta.url));
  await page.goto("series");
  await page.locator("#series-file-input").setInputFiles(example("limestone_series.csv"));
  await page.getByRole("button", { name: "Анализировать серию", exact: true }).click();
  await page.getByRole("checkbox", { name: /стенд|прибор/i }).check();
  await page.getByRole("button", { name: "Распознать элементы", exact: true }).click();
  await expect(page.getByText("Mg, Ca, Fe", { exact: true })).toBeVisible();
  await diagnostics(page);
  await page.goto("measured");
  await page.getByLabel(/Файл спектра/).setInputFiles(example("limestone_mean.csv"));
  await page.getByRole("button", { name: /Подставить прибор/ }).click();
  await page.getByRole("checkbox", { name: /нанометр|нм/i }).check();
  await page.getByLabel(/Среда измерения шкалы/).selectOption("vacuum");
  await page.getByLabel(/Источник калибровки шкалы/).fill("ChemCam CCS");
  await page.getByLabel(/Рассчитать SHA-256/).setInputFiles(example("limestone_series.csv"));
  await expect(page.getByLabel(/SHA-256 источника шкалы/)).toHaveValue(/^[0-9a-f]{64}$/);
  await page.locator("#submit-measured-analysis").click();
  await expect(page).toHaveURL(/measured\?prediction=/);
  await page.reload();
  await expect(page.locator(".measured-summary")).toContainText("Mg, Ca, Fe");

  await page.goto("batch");
  await page.getByRole("button", { name: "Открыть пример" }).click();
  const matrix = page.getByTestId("batch-assay-card");
  await expect(matrix).toBeVisible();
  for (const level of ["0.9", "0.99", "0.95"]) {
    await matrix.getByLabel(/Уровень доверия/i).selectOption(level);
    await settled(page);
    const file = page.waitForEvent("download");
    await matrix.getByRole("link", { name: /Скачать таблицу/ }).click();
    await file;
  }

  // Last, so that the catalogues hold everything recorded above.
  for (const path of ["analysis", "compare", "measured", "series", "system", "methods"]) {
    await page.goto(path);
    await settled(page);
    await expect(page.locator(".notice.error, .notice-error")).toHaveCount(0);
  }
}

const post = (page: Page, path: string, body: Body) => page.evaluate(
  async ([url, text]) => {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: text });
    return response.ok ? response.json() : null;
  }, [API + path, JSON.stringify(body)]);
const get = (page: Page, path: string) => page.evaluate(async (url) => (await fetch(url)).json(), API + path);

/** Options a visitor may switch that the walk does not click one by one. */
async function recordOptions(page: Page, requests: { path: string; body: Body }[]) {
  const base = requests.filter(({ body }) => (body.transfer_profile_id ?? "identity") === "identity");
  for (const { path, body } of base) {
    if (path.startsWith("/plasma/"))
      for (const element of elements) for (const width of widths)
        await post(page, path, { ...body, ...Object.fromEntries(Object.entries({ element, instrumental_fwhm_nm: width }).filter(([name]) => name in body)) });
    if (path === "/quantitative/predict")
      for (const level of confidences) await post(page, path, { ...body, confidence_level: level });
    if (path === "/dossier/generate")
      for (const change of [...confidences.map((level) => ({ confidence_level: level })), ...elements.map((element) => ({ plasma_element: element }))]) {
        const dossier = await post(page, path, { ...body, ...change });
        for (const format of ["html", "csv", "json"])
          await page.evaluate((url) => fetch(url).then((response) => response.blob()).then(() => undefined), `${API}/dossier/${dossier.dossier_id}/download?format=${format}`);
      }
  }
  // Every other spectrum of the catalogue: opening, all models, default diagnostics, any pair.
  const catalogue = (await get(page, "/spectra?limit=20")).items as { spectrum_id: string }[];
  const ids = catalogue.map((item) => item.spectrum_id);
  const models = (await get(page, "/models") as { model_id: string; ready: boolean }[]).filter((model) => model.ready);
  const open = async (id: string, choice = models) => {
    await get(page, `/spectra/${id}`);
    for (const { model_id } of choice) {
      const prediction = await post(page, "/predict", { input_type: "spectrum_id", spectrum_id: id, model_id });
      await get(page, `/predictions/${prediction.prediction_id}`);
      if (model_id.endsWith("nnls")) await get(page, `/predictions/${prediction.prediction_id}/assembly`);
    }
  };
  for (const id of ids) {
    await open(id);
    for (const { path, body } of base.filter((item) => item.body.spectrum_id && !["/predict", "/transfer/apply"].includes(item.path)))
      await post(page, path, { ...body, spectrum_id: id });
    for (const other of ids) if (other !== id) await post(page, "/spectra/compare", { left_id: id, right_id: other });
  }
  // Every position of both sliders for every offered sample.
  for (const sample of samples) for (const shift of shifts) for (const { snr } of noises)
    await get(page, stressPath(sample, shift, snr));
  // The generator with its default settings: any element or pair, in the order of clicks.
  const generator = requests.find(({ path, body }) => path === "/spectra/generate" && String(body.elements) === "Mg,Ca")!;
  const { elements: symbols } = await get(page, "/elements") as { elements: string[] };
  for (const first of symbols) for (const second of symbols) {
    const chosen = [...new Set([first, second])];
    const spectrum = await post(page, generator.path, { ...generator.body, elements: chosen, component_weights: chosen.map(() => 1) });
    await open(spectrum.spectrum_id, models.filter(({ model_id }) => ["builtin-nnls", "line-logistic", "line-logistic-robust"].includes(model_id)));
  }
}

/** The queue of the one-click example, already finished: the static site cannot replay its progress. */
async function prepareBatch(request: APIRequestContext) {
  const files = await Promise.all(batchExample.files.map(async (relative_path) => ({
    relative_path, buffer: gunzipSync(await readFile(join(import.meta.dirname, `../public/examples/${relative_path}.gz`))),
  })));
  const created = await request.post(`${API}/batches`, { data: {
    ...batchExample.request,
    expected_files: files.map(({ relative_path, buffer }) => ({ relative_path, size_bytes: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex") })),
  } });
  expect(created.ok(), await created.text()).toBe(true);
  const { batch_id: id } = await created.json();
  for (const { relative_path, buffer } of files) {
    const sent = await request.post(`${API}/batches/${id}/files`, { multipart: { relative_path, units: "nm", wavelength_medium: "vacuum",
      file: { name: relative_path, mimeType: "text/csv", buffer } } });
    expect(sent.ok(), await sent.text()).toBe(true);
  }
  await request.post(`${API}/batches/${id}/start`, { data: {} });
  await expect.poll(async () => (await (await request.get(`${API}/batches/${id}`)).json()).status, { timeout: 120_000 }).toBe("completed");
}

test("the published demo answers everything it offers", async ({ page, request }, info) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  if (info.project.name === "replay") {
    page.on("console", (message) => { if (message.text().startsWith("demo: not recorded")) problems.push(message.text()); });
    await walk(page);
    expect(problems).toEqual([]);
    return;
  }

  const saved = new Map<string, Saved>();
  await page.exposeFunction("demoLoad", (key: string) => saved.get(key) ?? null);
  await page.exposeFunction("demoSave", (key: string, status: number, type: string, body: string) => { saved.set(key, { status, type, body }); });
  const requests = new Map<string, { path: string; body: Body }>();
  page.on("request", (sent) => {
    const path = new URL(sent.url()).pathname.replace(API, "");
    if (sent.method() === "POST" && /^\/(plasma|quantitative|dossier|transfer|predict|spectra\/generate)/.test(path))
      requests.set(path + sent.postData(), { path, body: sent.postDataJSON() });
  });
  await prepareBatch(request);
  await walk(page);
  await recordOptions(page, [...requests.values()]);
  expect(problems).toEqual([]);

  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  const index: Record<string, { status: number; type: string; file: string }> = {};
  for (const [key, { status, type, body }] of saved) {
    const bytes = Buffer.from(body, "base64");
    const file = `${createHash("sha256").update(bytes).digest("hex").slice(0, 24)}.${type.includes("json") ? "json" : "txt"}`;
    await writeFile(join(output, file), bytes);
    index[key] = { status, type, file };
  }
  await writeFile(join(output, "index.json"), JSON.stringify(index));
});
