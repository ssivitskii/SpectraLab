import type { components } from "./schema";
import { stressPath } from "../lib/stress";
export type Spectrum = components["schemas"]["SpectrumResponse"] & {
  units?: string;
  wavelength_medium?: string;
};
export type Prediction = components["schemas"]["PredictionResponse"];
export type PredictionAssembly = components["schemas"]["PredictionAssemblyResponse"];
export type GenerateInput = components["schemas"]["GenerateSpectrumRequest"];
export type ModelInfo = components["schemas"]["ModelInfo"];
export type ElementsInfo = components["schemas"]["ElementsInfo"];
export type ExperimentSummary = components["schemas"]["ExperimentSummary"];
export type Metrics = components["schemas"]["ExperimentMetrics"];
export type Estimate = components["schemas"]["AggregateStatistic"];
export type Aggregate = components["schemas"]["SeriesAggregate"];
export type Experiment = components["schemas"]["ExperimentDetail"];
export type MeasurementMetadata = components["schemas"]["MeasurementMetadata"];
export type SpectrumComparison = components["schemas"]["SpectrumComparison"];
export type StressResponse = components["schemas"]["StressResponse"];
export type PlasmaHeating = components["schemas"]["PlasmaHeatingResponse"];
export type SpectrumSummary = components["schemas"]["SpectrumSummary"];
export type Page<T> = { items: T[]; next_cursor: string | null };
export type Capabilities = components["schemas"]["ServiceCapabilities"];
export type Job = components["schemas"]["JobResponse"];
export type BatchFileDescriptor = components["schemas"]["BatchFileDescriptor"];
export type BatchFile = components["schemas"]["BatchFile"];
export type BatchResult = components["schemas"]["BatchResult"];
export type Batch = components["schemas"]["BatchResponse"];
export type BatchInput = components["schemas"]["BatchRequest"];
export type BatchSampleAssayDto = components["schemas"]["BatchSampleAssayDto"];
export type BatchAssaySummaryDto = components["schemas"]["BatchAssaySummaryDto"];
export type BatchAssayResponse = components["schemas"]["BatchAssayResponse"];
export type InstrumentProfileInfo = components["schemas"]["InstrumentProfileInfo"];
export type MeasuredPredictionResponse = components["schemas"]["MeasuredPredictionResponse"];
export type MeasuredPredictionElement = components["schemas"]["MeasuredPredictionElement"];
export type SystemStatusResponse = components["schemas"]["SystemStatusResponse"];
export type WorkerStatus = components["schemas"]["WorkerStatus"];
export type QueueStatus = components["schemas"]["QueueStatus"];
export type StorageStatus = components["schemas"]["StorageStatus"];
export type StorageCategory = components["schemas"]["StorageCategory"];
export type BackupStatus = components["schemas"]["BackupStatus"];
export type AxisMetadata = components["schemas"]["AxisMetadata"];
export type MeasurementMetadataPayload = components["schemas"]["MeasurementMetadataPayload"];
export type ScaleRequirements = components["schemas"]["ScaleRequirements"];
export type CoverageRequirements = components["schemas"]["CoverageRequirements"];
export type SeriesShotDiagnostic = components["schemas"]["SeriesShotDiagnostic"];
export type SeriesAggregatePoint = components["schemas"]["SeriesAggregatePoint"];
export type SeriesAnalysisResponse = components["schemas"]["SeriesAnalysisResponse"];
export type SeriesSummaryItem = components["schemas"]["SeriesSummaryItem"];
export type SeriesListResponse = components["schemas"]["SeriesListResponse"];
export type SeriesAnalysisRequestJson = components["schemas"]["SeriesAnalysisRequestJson"];
export type BoltzmannPointDto = components["schemas"]["BoltzmannPointDto"];
export type BoltzmannFitDto = components["schemas"]["BoltzmannFitDto"];
export type StarkDensityDto = components["schemas"]["StarkDensityDto"];
export type McWhirterDto = components["schemas"]["McWhirterDto"];
export type PlasmaDiagnosticsSummaryDto = components["schemas"]["PlasmaDiagnosticsSummaryDto"];
export type PlasmaDiagnosticsResponse = components["schemas"]["PlasmaDiagnosticsResponse"];
export type PlasmaDiagnosticsRequest = components["schemas"]["PlasmaDiagnosticsRequest"];
export type QuantitativePredictionDto = components["schemas"]["QuantitativePredictionDto"];
export type QuantitativeReportResponse = components["schemas"]["QuantitativeReportResponse"];
export type QuantitativePredictRequest = components["schemas"]["QuantitativePredictRequest"];
export type TransferProfileSummaryDto = components["schemas"]["TransferProfileSummaryDto"];
export type TransferProfilesListResponse = components["schemas"]["TransferProfilesListResponse"];
export type TransferDiagnosticsDto = components["schemas"]["TransferDiagnosticsDto"];
export type TransferApplyRequest = components["schemas"]["TransferApplyRequest"];
export type TransferApplyResponse = components["schemas"]["TransferApplyResponse"];
export type TransferFitRequest = components["schemas"]["TransferFitRequest"];
export type TransferFitResponse = components["schemas"]["TransferFitResponse"];
export type LineEvidenceDto = components["schemas"]["LineEvidenceDto"];
export type ExplainabilityReportDto = components["schemas"]["ExplainabilityReportDto"];
export type MeasurementDossierResponse = components["schemas"]["MeasurementDossierResponse"];
export type DossierGenerateRequest = components["schemas"]["DossierGenerateRequest"];
export type DoubletAbsorptionDto = components["schemas"]["DoubletAbsorptionDto"];
export type SelfAbsorptionResponse = components["schemas"]["SelfAbsorptionResponse"];
export type SelfAbsorptionRequest = components["schemas"]["SelfAbsorptionRequest"];
export type CFLibsElementDto = components["schemas"]["CFLibsElementDto"];
export type CFLibsResponse = components["schemas"]["CFLibsResponse"];
export type CFLibsRequest = components["schemas"]["CFLibsRequest"];
export type PlasmaElement = NonNullable<CFLibsRequest["element"]>;
export type FeatureContributionDto = components["schemas"]["FeatureContributionDto"];
export type ApplicabilitySpaceResponse = components["schemas"]["ApplicabilitySpaceResponse"];
export type ApplicabilitySpaceRequest = components["schemas"]["ApplicabilitySpaceRequest"];
export type RequestOptions = { signal?: AbortSignal; timeoutMs?: number };
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown;
  constructor(message: string, code: string, status = 0, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
export async function request<T>(
  path: string,
  init: RequestInit = {},
  options: RequestOptions = {},
  binary = false,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? 30_000);
  try {
    const response = await fetch(`/api/v1${path}`, {
      ...init,
      signal: controller.signal,
    });
    if (binary && response.ok) return (await response.blob()) as T;
    const raw = await response.text();
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new ApiError(
        response.ok
          ? "Сервис вернул некорректный ответ. Повторите запрос."
          : `Ошибка шлюза HTTP ${response.status}. Повторите запрос.`,
        "invalid_response",
        response.status,
      );
    }
    if (!response.ok) {
      const body = data as {
        error?: { message?: string; code?: string; details?: unknown };
      };
      throw new ApiError(
        body.error?.message ?? `Ошибка HTTP ${response.status}`,
        body.error?.code ?? "http_error",
        response.status,
        body.error?.details,
      );
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (controller.signal.aborted)
      throw new ApiError(
        timedOut
          ? "Сервис не ответил вовремя. Повторите запрос."
          : "Запрос отменён.",
        timedOut ? "timeout" : "cancelled",
      );
    throw new ApiError(
      "Не удалось связаться с сервисом. Проверьте соединение и повторите запрос.",
      "network_error",
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}
const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const queryString = (values: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  Object.entries(values).forEach(([k, v]) => {
    if (v !== undefined && v !== "") search.set(k, String(v));
  });
  return search.toString();
};
export const api = {
  capabilities: (options?: RequestOptions) =>
    request<Capabilities>("/capabilities", {}, options),
  elements: (options?: RequestOptions) =>
    request<ElementsInfo>("/elements", {}, options),
  models: (options?: RequestOptions) =>
    request<ModelInfo[]>("/models", {}, options),
  spectrum: (id: string, options?: RequestOptions) =>
    request<Spectrum>(`/spectra/${encodeURIComponent(id)}`, {}, options),
  compareSpectra: (leftId: string, rightId: string, options?: RequestOptions) =>
    request<SpectrumComparison>(
      "/spectra/compare",
      json({ left_id: leftId, right_id: rightId } satisfies components["schemas"]["SpectrumComparisonRequest"]),
      options,
    ),
  stress: (elements: string[], shiftNm: number, snrDb: number | null, options?: RequestOptions) =>
    request<StressResponse>(stressPath(elements, shiftNm, snrDb), {}, options),
  plasmaHeating: (options?: RequestOptions) => request<PlasmaHeating>("/plasma/heating", {}, options),
  spectra: (cursor?: string, options?: RequestOptions) =>
    request<Page<SpectrumSummary>>(
      `/spectra?${queryString({ limit: 20, cursor })}`,
      {},
      options,
    ),
  metadata: (id: string, value: MeasurementMetadata) =>
    request<Spectrum>(`/spectra/${encodeURIComponent(id)}/metadata`, {
      ...json(value),
      method: "PATCH",
    }),
  generate: (input: GenerateInput) =>
    request<Spectrum>("/spectra/generate", json(input)),
  upload: (
    file: File,
    medium: string,
    units: string,
    metadata: MeasurementMetadata = {},
  ) => {
    const body = new FormData();
    body.append("file", file);
    body.append("units", units);
    body.append("wavelength_medium", medium);
    body.append("measurement_metadata", JSON.stringify(metadata));
    return request<Spectrum>("/spectra/upload", { method: "POST", body });
  },
  getPrediction: (id: string, options?: RequestOptions) =>
    request<Prediction>(`/predictions/${encodeURIComponent(id)}`, {}, options),
  getAssembly: (id: string, options?: RequestOptions) =>
    request<PredictionAssembly>(`/predictions/${encodeURIComponent(id)}/assembly`, {}, options),
  predict: (spectrum_id: string, model_id: string, options?: RequestOptions) =>
    request<Prediction>(
      "/predict",
      json({
        input_type: "spectrum_id",
        spectrum_id,
        model_id,
      } satisfies components["schemas"]["PredictByIdRequest"]),
      options,
    ),
  experiments: (options?: RequestOptions) =>
    request<ExperimentSummary[]>("/experiments", {}, options),
  experimentCatalog: (
    filters: Record<string, string | undefined>,
    options?: RequestOptions,
  ) =>
    request<Page<ExperimentSummary>>(
      `/experiments/catalog?${queryString({ limit: 20, ...filters })}`,
      {},
      options,
    ),
  experiment: (id: string, options?: RequestOptions) =>
    request<Experiment>(`/experiments/${encodeURIComponent(id)}`, {}, options),
  jobs: (options?: RequestOptions) => request<Job[]>("/jobs", {}, options),
  job: (id: string, options?: RequestOptions) =>
    request<Job>(`/jobs/${encodeURIComponent(id)}`, {}, options),
  createJob: (input: {
    seeds: number[];
    config_name: string;
    idempotency_key: string;
  }) => request<Job>("/jobs", json(input)),
  cancelJob: (id: string) =>
    request<Job>(`/jobs/${encodeURIComponent(id)}/cancel`, json({})),
  batches: (options?: RequestOptions) =>
    request<Batch[]>("/batches", {}, options),
  batch: (id: string, options?: RequestOptions) =>
    request<Batch>(`/batches/${encodeURIComponent(id)}`, {}, options),
  createBatch: (input: BatchInput) => request<Batch>("/batches", json(input)),
  uploadBatchFile: (
    id: string,
    file: File,
    relativePath: string,
    capabilities: Capabilities,
    options?: RequestOptions,
  ) => {
    const body = new FormData();
    body.append("file", file);
    body.append("relative_path", relativePath);
    body.append("units", capabilities.spectrum.units);
    body.append("wavelength_medium", capabilities.spectrum.wavelength_medium);
    return request<BatchFile>(
      `/batches/${encodeURIComponent(id)}/files`,
      { method: "POST", body },
      options,
    );
  },
  rejectBatchFile: (
    id: string,
    input: BatchFileDescriptor & { error_code: string; error_message: string },
  ) =>
    request<BatchFile>(
      `/batches/${encodeURIComponent(id)}/rejections`,
      json(input),
    ),
  startBatch: (id: string) =>
    request<Batch>(`/batches/${encodeURIComponent(id)}/start`, json({})),
  cancelBatch: (id: string) =>
    request<Batch>(`/batches/${encodeURIComponent(id)}/cancel`, json({})),
  resumeBatch: (id: string) =>
    request<Batch>(`/batches/${encodeURIComponent(id)}/resume`, json({})),
  batchAssayMatrix: (batchId: string, confidenceLevel = 0.95, options?: RequestOptions) =>
    request<BatchAssayResponse>(
      `/batches/${encodeURIComponent(batchId)}/assay-matrix?confidence_level=${confidenceLevel}`,
      {},
      options,
    ),
  batchAssayMatrixDownloadUrl: (batchId: string, confidenceLevel = 0.95) =>
    `/api/v1/batches/${encodeURIComponent(batchId)}/assay-matrix/download?confidence_level=${confidenceLevel}`,
  export: async (
    kind: "spectra" | "predictions" | "experiments" | "batches",
    id: string,
    format = "zip",
  ) => {
    const blob = await request<Blob>(
      `/${kind}/${encodeURIComponent(id)}/export?${queryString({ format })}`,
      {},
      {},
      true,
    );
    saveBlob(`spectralab-${id}.${format}`, blob);
  },
  instrumentProfiles: (options?: RequestOptions) =>
    request<InstrumentProfileInfo[]>("/instrument-profiles", {}, options),
  instrumentProfile: (profile_id: string, options?: RequestOptions) =>
    request<InstrumentProfileInfo>(
      `/instrument-profiles/${encodeURIComponent(profile_id)}`,
      {},
      options,
    ),
  createMeasuredPrediction: (
    body: FormData | components["schemas"]["MeasuredPredictionRequestJson"],
    options?: RequestOptions,
  ) => {
    if (body instanceof FormData) {
      return request<MeasuredPredictionResponse>(
        "/measured-predictions",
        { method: "POST", body },
        options,
      );
    }
    return request<MeasuredPredictionResponse>(
      "/measured-predictions",
      json(body),
      options,
    );
  },
  measuredPrediction: (prediction_id: string, options?: RequestOptions) =>
    request<MeasuredPredictionResponse>(
      `/measured-predictions/${encodeURIComponent(prediction_id)}`,
      {},
      options,
    ),
  exportMeasured: async (
    id: string,
    format: "json" | "csv" | "zip" = "zip",
  ) => {
    const blob = await request<Blob>(
      `/measured-predictions/${encodeURIComponent(id)}/export?${queryString({ format })}`,
      {},
      {},
      true,
    );
    saveBlob(`spectralab-measured-${id}.${format}`, blob);
  },
  systemStatus: (options?: RequestOptions) =>
    request<SystemStatusResponse>("/system/status", {}, options),
  analyzeSeries: (
    body: FormData | components["schemas"]["SeriesAnalysisRequestJson"],
    options?: RequestOptions,
  ) => {
    if (body instanceof FormData) {
      return request<SeriesAnalysisResponse>(
        "/series/analyze",
        { method: "POST", body },
        options,
      );
    }
    return request<SeriesAnalysisResponse>(
      "/series/analyze",
      json(body),
      options,
    );
  },
  seriesList: (options?: RequestOptions & { limit?: number; offset?: number }) =>
    request<SeriesListResponse>(
      `/series?${queryString({ limit: options?.limit ?? 50, offset: options?.offset ?? 0 })}`,
      {},
      options,
    ),
  series: (series_id: string, options?: RequestOptions) =>
    request<SeriesAnalysisResponse>(
      `/series/${encodeURIComponent(series_id)}`,
      {},
      options,
    ),
  downloadSeriesFile: async (series_id: string, filename: string) => {
    const blob = await request<Blob>(
      `/series/${encodeURIComponent(series_id)}/files/${encodeURIComponent(filename)}`,
      {},
      {},
      true,
    );
    saveBlob(filename, blob);
  },
  seriesMeasuredProfile: (
    series_id: string,
    body: components["schemas"]["SeriesProfileRequest"],
    options?: RequestOptions,
  ) =>
    request<MeasuredPredictionResponse>(
      `/series/${encodeURIComponent(series_id)}/measured-profile`,
      json(body),
      options,
    ),
  deleteSeries: (series_id: string, options?: RequestOptions) =>
    request<{ success: boolean; series_id: string }>(
      `/series/${encodeURIComponent(series_id)}`,
      { method: "DELETE" },
      options,
    ),
  plasmaDiagnostics: (
    body: PlasmaDiagnosticsRequest,
    options?: RequestOptions,
  ) =>
    request<PlasmaDiagnosticsResponse>(
      "/plasma/diagnostics",
      json(body),
      options,
    ),
  plasmaSelfAbsorption: (
    body: SelfAbsorptionRequest,
    options?: RequestOptions,
  ) =>
    request<SelfAbsorptionResponse>(
      "/plasma/self-absorption",
      json(body),
      options,
    ),
  plasmaCFLibs: (
    body: CFLibsRequest,
    options?: RequestOptions,
  ) =>
    request<CFLibsResponse>(
      "/plasma/cf-libs",
      json(body),
      options,
    ),
  quantitativePredict: (
    body: QuantitativePredictRequest,
    options?: RequestOptions,
  ) =>
    request<QuantitativeReportResponse>(
      "/quantitative/predict",
      json(body),
      options,
    ),
  quantitativeApplicabilitySpace: (
    body: ApplicabilitySpaceRequest,
    options?: RequestOptions,
  ) =>
    request<ApplicabilitySpaceResponse>(
      "/quantitative/applicability-space",
      json(body),
      options,
    ),
  transferProfiles: (options?: RequestOptions) =>
    request<TransferProfilesListResponse>("/transfer/profiles", {}, options),
  transferProfile: (profileId: string, options?: RequestOptions) =>
    request<TransferProfileSummaryDto>(
      `/transfer/profiles/${encodeURIComponent(profileId)}`,
      {},
      options,
    ),
  transferApply: (body: TransferApplyRequest, options?: RequestOptions) =>
    request<TransferApplyResponse>("/transfer/apply", json(body), options),
  transferFit: (body: TransferFitRequest, options?: RequestOptions) =>
    request<TransferFitResponse>("/transfer/fit", json(body), options),
  dossierGenerate: (body: DossierGenerateRequest, options?: RequestOptions) =>
    request<MeasurementDossierResponse>("/dossier/generate", json(body), options),
  dossierGet: (id: string, options?: RequestOptions) =>
    request<MeasurementDossierResponse>(`/dossier/${encodeURIComponent(id)}`, {}, options),
  dossierDownloadUrl: (id: string, format: "json" | "html" | "csv" = "json") =>
    `/api/v1/dossier/${encodeURIComponent(id)}/download?format=${format}`,
};
function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  window.dispatchEvent(new CustomEvent(DOWNLOAD_EVENT, { detail: { name } }));
}
/** Fired when the app starts a file download; the shell shows a short confirmation. */
export const DOWNLOAD_EVENT = "spectralab:download";
export function download(name: string, content: string, type: string) {
  saveBlob(name, new Blob([content], { type }));
}
export function validationMessages(
  error: Error | null | undefined,
): { field: string; message: string }[] {
  if (!(error instanceof ApiError) || !Array.isArray(error.details)) return [];
  return error.details.map(
    (item: { loc?: (string | number)[]; msg?: string }) => ({
      field: item.loc?.filter((p) => p !== "body").join(".") ?? "file",
      message: item.msg ?? "Некорректное значение",
    }),
  );
}
export async function validateUpload(
  file: File,
  medium: string,
  capability: Capabilities,
): Promise<void> {
  const limits = capability.spectrum;
  if (medium !== limits.wavelength_medium)
    throw new ApiError(
      `Среда ${medium} не поддерживается. Выберите ${limits.wavelength_medium}.`,
      "unsupported_medium",
    );
  if (file.size > limits.max_upload_bytes)
    throw new ApiError(
      `Размер CSV превышает ${limits.max_upload_bytes.toLocaleString("ru")} байт.`,
      "file_too_large",
    );
  if (!file.name.toLowerCase().endsWith(".csv"))
    throw new ApiError("Выберите файл с расширением .csv.", "invalid_csv");
  const raw =
    typeof file.text === "function"
      ? await file.text()
      : await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () =>
            reject(
              new ApiError("Не удалось прочитать файл.", "file_read_error"),
            );
          reader.readAsText(file);
        });
  const rows = raw
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  const headers = rows
    .shift()
    ?.split(",")
    .map((s) => s.trim());
  if (headers?.join(",") !== limits.csv_columns.join(","))
    throw new ApiError(
      `CSV должен начинаться с ${limits.csv_columns.join(",")}.`,
      "invalid_csv_header",
    );
  if (rows.length < 2 || rows.length > limits.max_points)
    throw new ApiError(
      `CSV должен содержать от 2 до ${limits.max_points.toLocaleString("ru")} точек.`,
      "invalid_point_count",
    );
  for (const [index, row] of rows.entries()) {
    const cells = row.split(",");
    if (
      cells.length !== headers.length ||
      cells.some((value) => !value.trim() || !Number.isFinite(Number(value)))
    )
      throw new ApiError(
        `Строка ${index + 2}: нужны конечные числовые значения.`,
        "invalid_csv_value",
      );
  }
}
export type ParsedMeasuredCsv = {
  wavelength_nm: number[];
  intensity: number[];
  pointCount: number;
  minWavelength: number;
  maxWavelength: number;
  minIntensity: number;
  maxIntensity: number;
};
export async function computeFileSha256(file: File | Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  const hashArray = Array.from(new Uint8Array(digest));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function validateMeasuredCsv(
  file: File,
  maxPoints = 100_000,
  maxBytes = 16_000_000,
): Promise<ParsedMeasuredCsv> {
  if (file.size > maxBytes) {
    throw new ApiError(
      `Размер CSV (${(file.size / 1_000_000).toFixed(2)} МБ) превышает лимит ${(maxBytes / 1_000_000).toFixed(0)} МБ.`,
      "file_too_large",
    );
  }
  if (!file.name.toLowerCase().endsWith(".csv")) {
    throw new ApiError("Файл спектра должен иметь расширение .csv.", "invalid_csv");
  }
  const raw =
    typeof file.text === "function"
      ? await file.text()
      : await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () =>
            reject(new ApiError("Не удалось прочитать файл CSV.", "file_read_error"));
          reader.readAsText(file);
        });
  const lines = raw
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  if (lines.length < 3) {
    throw new ApiError(
      "CSV должен содержать заголовок и как минимум 2 строки с данными.",
      "invalid_point_count",
    );
  }
  const headerLine = lines[0].trim();
  const headerCells = headerLine.split(",").map((s) => s.trim());
  if (
    headerCells.length !== 2 ||
    headerCells[0] !== "wavelength_nm" ||
    headerCells[1] !== "intensity"
  ) {
    throw new ApiError(
      `Заголовок CSV должен быть точно 'wavelength_nm,intensity' (получено: '${headerLine}').`,
      "invalid_csv_header",
    );
  }
  const dataRows = lines.slice(1);
  if (dataRows.length > maxPoints) {
    throw new ApiError(
      `Число точек в CSV (${dataRows.length}) превышает лимит ${maxPoints.toLocaleString("ru")}.`,
      "too_many_points",
    );
  }
  const wave: number[] = [];
  const inten: number[] = [];
  let minW = Infinity;
  let maxW = -Infinity;
  let minI = Infinity;
  let maxI = -Infinity;
  for (let idx = 0; idx < dataRows.length; idx++) {
    const row = dataRows[idx].trim();
    if (!row) continue;
    const parts = row.split(",");
    if (parts.length !== 2) {
      throw new ApiError(
        `Строка ${idx + 2}: ожидаются ровно 2 значения (длина волны и интенсивность).`,
        "invalid_csv_row",
      );
    }
    const w = Number(parts[0].trim());
    const i = Number(parts[1].trim());
    if (!Number.isFinite(w) || !Number.isFinite(i)) {
      throw new ApiError(
        `Строка ${idx + 2}: значения должны быть конечными числами.`,
        "invalid_csv_value",
      );
    }
    if (wave.length > 0 && w <= wave[wave.length - 1]) {
      throw new ApiError(
        `Строка ${idx + 2}: длины волн должны строго возрастать (${w} <= ${wave[wave.length - 1]}).`,
        "unsorted_wavelengths",
      );
    }
    wave.push(w);
    inten.push(i);
    if (w < minW) minW = w;
    if (w > maxW) maxW = w;
    if (i < minI) minI = i;
    if (i > maxI) maxI = i;
  }
  if (wave.length < 2) {
    throw new ApiError(
      "CSV должен содержать не менее двух строк числовых данных.",
      "invalid_point_count",
    );
  }
  return {
    wavelength_nm: wave,
    intensity: inten,
    pointCount: wave.length,
    minWavelength: minW,
    maxWavelength: maxW,
    minIntensity: minI,
    maxIntensity: maxI,
  };
}

export type ParsedSeriesPreview = {
  shotCount: number;
  pointCount: number;
  minWavelength: number;
  maxWavelength: number;
  previewWavelengths: number[];
  previewShots: { shotNumber: number; values: number[] }[];
};

export function parseSeriesCsvPreview(csvText: string, maxPoints = 100_000): ParsedSeriesPreview {
  const lines = csvText.trim().split(/\r?\n/);
  if (lines.length < 2) {
    throw new ApiError(
      "CSV должен содержать заголовок и данные серии выстрелов.",
      "invalid_point_count",
    );
  }

  let shotCount: number | null = null;
  let headerIndex = -1;
  let headerFields: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      const content = line.slice(1).trim();
      const nshotsMatch = content.match(/NSHOTS\s*=\s*(\d+)/i);
      if (nshotsMatch) {
        shotCount = Number(nshotsMatch[1]);
      } else if (content.toLowerCase().startsWith("wave")) {
        headerIndex = i;
        headerFields = content.split(",").map((s) => s.trim().toLowerCase());
        break;
      }
    } else if (line.toLowerCase().startsWith("wave") || line.toLowerCase().startsWith("wavelength_nm")) {
      headerIndex = i;
      headerFields = line.split(",").map((s) => s.trim().toLowerCase());
      break;
    }
  }

  if (headerIndex === -1) {
    throw new ApiError(
      "Не найден заголовок с длинами волн ('# wave' или 'wavelength_nm').",
      "invalid_csv_header",
    );
  }

  const shotCols: { colIndex: number; shotNumber: number }[] = [];
  for (let c = 1; c < headerFields.length; c++) {
    const col = headerFields[c];
    const match = col.match(/^shot(\d+)$/i);
    if (match) {
      shotCols.push({ colIndex: c, shotNumber: Number(match[1]) });
    }
  }

  const detectedShotCount = shotCount ?? shotCols.length;
  if (detectedShotCount < 1) {
    throw new ApiError(
      "Не удалось определить столбцы выстрелов (ожидались shot1, shot2...).",
      "no_shots_found",
    );
  }

  const wave: number[] = [];
  const shotsData: number[][] = shotCols.map(() => []);

  const dataLines = lines.slice(headerIndex + 1);
  for (let idx = 0; idx < dataLines.length; idx++) {
    const row = dataLines[idx].trim();
    if (!row || row.startsWith("#")) continue;
    const parts = row.split(",");
    if (parts.length < headerFields.length) continue;

    const w = Number(parts[0].trim());
    if (!Number.isFinite(w)) continue;
    wave.push(w);

    for (let s = 0; s < shotCols.length; s++) {
      const val = Number(parts[shotCols[s].colIndex]?.trim());
      shotsData[s].push(Number.isFinite(val) ? val : 0);
    }
    if (wave.length >= maxPoints) break;
  }

  if (wave.length < 2) {
    throw new ApiError(
      "CSV должен содержать не менее двух строк числовых данных.",
      "invalid_point_count",
    );
  }

  return {
    shotCount: detectedShotCount,
    pointCount: wave.length,
    minWavelength: wave[0],
    maxWavelength: wave[wave.length - 1],
    previewWavelengths: wave,
    previewShots: shotCols.map((c, idx) => ({
      shotNumber: c.shotNumber,
      values: shotsData[idx],
    })),
  };
}
