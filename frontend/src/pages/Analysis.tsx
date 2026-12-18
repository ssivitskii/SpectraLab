import type { ReactNode } from "react";
import type { PeakSelection } from "../components/peakExamples";
import { SpectrumLibrary } from "../components/SpectrumLibrary";
import { SpectrumDiagnostics } from "../components/SpectrumDiagnostics";
import { AnalysisSteps } from "../components/AnalysisSteps";
import { AnalysisWelcome } from "../components/AnalysisWelcome";
import { ElementDecisionTable } from "../components/ElementDecisionTable";
import { SpectrumPresentation, SpectrumSource } from "../components/SpectrumPresentation";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  api,
  ApiError,
  download,
  validateUpload,
  type MeasurementMetadata,
  type Prediction,
  type Spectrum,
} from "../api/client";
import { SpectrumChart } from "../components/Chart";
import { ModelExplanation } from "../components/ModelExplanation";
import { NnlsAssembly } from "../components/NnlsAssembly";
import { ErrorNotice, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";

let recognitionSequence = 0;

export function Analysis() {
  const [search] = useSearchParams();
  const id = search.get("spectrum") ?? "";
  const location = useLocation();
  // Preserve workspace state for changes made inside it, reset on external navigation.
  const workspaceKey: string = location.state?.analysisKey ?? location.key;
  return (
    <>
      <header className="page-title">
        <div>
          <h1>Анализ спектра</h1>
        </div>
        <Link className="button" to="/generator" aria-label="Создать образец →">
          <Icon name="flask" />
          Создать образец
          <Icon name="arrowRight" />
        </Link>
      </header>
      <AnalysisWorkspace key={`${id}/${workspaceKey}`} id={id} workspaceKey={workspaceKey} />
    </>
  );
}
function AnalysisWorkspace({ id, workspaceKey }: { id: string; workspaceKey: string }) {
  const [search, setSearch] = useSearchParams();
  const { hash } = useLocation();
  const savedId = search.get("prediction");
  const presenting = search.get("view") === "presentation";
  const updateParams = useCallback((patch: Record<string, string | null>) => {
    const next = new URLSearchParams(search);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    if (next.toString() !== search.toString()) {
      setSearch(next, { replace: true, preventScrollReset: true, state: { analysisKey: workspaceKey } });
    }
  }, [search, setSearch, workspaceKey]);
  const onPresentationChange = (open: boolean) => updateParams({ view: open ? "presentation" : null });
  const requestedTab = search.get("tab");
  const tab: AnalysisTab = analysisTabs.some(([key]) => key === requestedTab) ? requestedTab as AnalysisTab : "result";
  const onTabChange = (next: AnalysisTab) => updateParams({ tab: next === "result" ? null : next });
  const onSelect = (spectrum: string) => setSearch({ spectrum });
  const setSelectedLine = (selection: PeakSelection | null) => updateParams({
    peak: selection?.symbol ?? null,
    line: selection?.lineIndex == null ? null : String(selection.lineIndex),
  });
  const queryClient = useQueryClient();
  const [selectedModels, setSelectedModels] = useState<string[]>();
  const [attempt, setAttempt] = useState<number | null>(null);
  const archived = useQuery({
    queryKey: ["savedPrediction", id, savedId],
    queryFn: async ({ signal }) => {
      if (!savedId || !/^[a-f0-9]{32}$/.test(savedId)) {
        throw new Error("Некорректный ID сохранённого результата.");
      }
      let record: Prediction;
      try {
        record = await api.getPrediction(savedId, { signal });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          throw new Error("Сохранённый результат не найден. Запустите распознавание ещё раз.");
        }
        throw error;
      }
      if (record.spectrum_id !== id || record.prediction_id !== savedId) {
        throw new Error("Сохранённый результат не соответствует выбранному спектру.");
      }
      return record;
    },
    enabled: Boolean(id && savedId && !attempt),
    retry: false,
    staleTime: Infinity,
  });
  const selected = selectedModels ?? [archived.data?.model_id ?? "builtin-nnls"];
  function changeModels(next: string[]) {
    setSelectedModels(next);
    setAttempt(null);
    updateParams({ prediction: null, peak: null, line: null });
  }
  const capabilities = useQuery({
    queryKey: ["capabilities"],
    queryFn: ({ signal }) => api.capabilities({ signal }),
  });
  const models = useQuery({
    queryKey: ["models"],
    queryFn: ({ signal }) => api.models({ signal }),
  });
  const spectrum = useQuery({
    queryKey: ["spectrum", id],
    queryFn: ({ signal }) => api.spectrum(id, { signal }),
    enabled: !!id,
  });
  const ready = selected.filter((model) =>
    models.data?.some((item) => item.model_id === model && item.ready),
  );
  const predictions = useQueries({
    queries: ready.map((model) => ({
      queryKey: ["prediction", id, model, attempt],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const record = await api.predict(id, model, { signal });
        if (record.spectrum_id != null && record.spectrum_id !== id) {
          throw new Error("Результат не соответствует выбранному спектру.");
        }
        return record;
      },
      enabled: !!spectrum.data && !!attempt,
      retry: false,
      staleTime: Infinity,
    })),
  });
  const resultQueries = attempt ? predictions : savedId ? [archived] : [];
  const primaryPrediction = resultQueries[0];
  const result = !primaryPrediction?.isFetching && !primaryPrediction?.error ? primaryPrediction?.data : undefined;
  useEffect(() => {
    if (hash === "#recognition-results" && result) {
      document.getElementById("recognition-results")?.scrollIntoView?.({ block: "start" });
    }
  }, [hash, result]);
  useEffect(() => {
    if (attempt && !savedId && result?.prediction_id && result.spectrum_id === id) {
      queryClient.setQueryData(["savedPrediction", id, result.prediction_id], result);
      updateParams({ prediction: result.prediction_id });
    }
  }, [attempt, savedId, result, id, queryClient, updateParams]);
  const peak = search.get("peak");
  const line = search.get("line");
  const index = line != null && /^\d+$/.test(line) ? Number(line) : undefined;
  const selectedLine = peak && result?.detected_elements.includes(peak)
    ? { symbol: peak, lineIndex: Number.isSafeInteger(index) ? index : undefined }
    : null;
  const recognizing = archived.isFetching || predictions.some(query => query.isFetching);
  const resultModels = attempt ? ready : [archived.data?.model_id ?? "Сохранённый результат"];
  const recognize = () => {
    setSelectedModels(selected);
    setAttempt(++recognitionSequence);
    updateParams({ prediction: null, peak: null, line: null });
  };
  const medium = capabilities.data?.spectrum.wavelength_medium ?? "";
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (!capabilities.data)
        throw new Error("Сначала загрузите возможности сервиса.");
      await validateUpload(file, medium, capabilities.data);
      return api.upload(file, medium, capabilities.data.spectrum.units);
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ["spectra"] });
      onSelect(data.spectrum_id);
    },
  });
  const demo = useMutation({
    mutationFn: () => api.generate({
      elements: ["Fe", "H", "Na"],
      component_weights: [1, 0.8, 0.5],
      seed: 42,
      instrumental_fwhm_nm: 0.5,
      sampling_step_nm: 0.05,
      profile: "gaussian",
      lorentzian_fwhm_nm: 0,
      ion_stage: 1,
      noise_model: "gaussian",
      snr_db: 20,
      photon_scale: 1000,
      read_noise_std: 0,
      background_level: 0,
      background_slope: 0,
      response_slope: 0,
      amplitude_variation: 0.08,
      calibration_shift_nm: 0,
    }),
    onSuccess: (data) => {
      queryClient.setQueryData(["spectrum", data.spectrum_id], data);
      void queryClient.invalidateQueries({ queryKey: ["spectra"] });
      onSelect(data.spectrum_id);
    },
  });
  const intake = (
    <>
      <label className="upload-zone">
        <Icon name="upload" />
        <strong>Загрузить CSV</strong>
        <span className="muted">Нажмите или перетащите файл сюда</span>
        <input
          aria-label="Загрузить CSV"
          aria-invalid={!!upload.error}
          aria-describedby="upload-format upload-error"
          type="file"
          accept=".csv,text/csv"
          disabled={upload.isPending || !capabilities.data}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) upload.mutate(file);
            event.target.value = "";
          }}
        />
      </label>
      <details className="control-details">
        <summary>Какой файл подойдёт</summary>
        <p id="upload-format" className="muted upload-format">
          {capabilities.data ? (
            <>Колонки <code>{capabilities.data.spectrum.csv_columns.join(",")}</code>.
              Диапазон {capabilities.data.spectrum.wavelength_start_nm}–{capabilities.data.spectrum.wavelength_end_nm} нм
              ({medium === "vacuum" ? "вакуум" : medium}), до {(capabilities.data.spectrum.max_upload_bytes / 1_000_000).toLocaleString("ru")} МБ.
            </>
          ) : "Загружаются требования к файлу…"}
        </p>
      </details>
      {upload.isPending && <Loading>Проверка и загрузка спектра…</Loading>}
      <ErrorNotice id="upload-error" error={upload.error} />
    </>
  );
  return (
    <>
    <AnalysisSteps
      spectrum={spectrum.data ? "ready" : spectrum.error ? "failed" : id ? "loading" : "none"}
      results={resultQueries.map((query) => query.error ? undefined : query.data?.detected_elements)}
      busy={predictions.some((query) => query.isFetching) ? "recognition" : archived.isFetching ? "restore" : undefined}
      offline={capabilities.isError} />
    <div className={`workspace analysis-workspace ${id ? "has-spectrum" : "select-spectrum"}`}
      onClickCapture={(event) => {
        // In-page links open the tab that holds their target before the browser scrolls to it.
        const href = event.target instanceof Element ? event.target.closest("a")?.getAttribute("href") : null;
        const target = href === "#recognition-results" ? "result" : href === "#spectrum-library" ? "library" : null;
        if (target && spectrum.data) {
          event.preventDefault();
          onTabChange(target);
          const anchor = target === "result" ? "recognition-results" : "spectrum-library";
          requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView?.({ block: "start" }));
        }
      }}>
      <aside className="panel controls" aria-label="Ввод и распознавание">
        <section className="control-section">
          <div className="section-heading">
            <Icon name="file" />
            <h2>{id ? "Входной спектр" : "Свой файл"}</h2>
          </div>
          <ErrorNotice error={capabilities.error} />
          {id ? (
            <details className="control-details" open={upload.isPending || !!upload.error || undefined}>
              <summary>Открыть другой файл</summary>
              {intake}
            </details>
          ) : intake}
          <a className="library-jump" href="#spectrum-library">
            <Icon name="folder" size={16} />История спектров
          </a>
        </section>
        {id && <section className="control-section">
          <div className="section-heading">
            <Icon name="layers" />
            <h2>Распознавание</h2>
          </div>
          <button
            className="primary full"
            disabled={!spectrum.data || !ready.length || recognizing}
            onClick={recognize}
          >
            <Icon name="play" />
            {recognizing
              ? "Распознавание…"
              : "Распознать элементы"}
          </button>
          <ErrorNotice error={models.error} />
          <details className="control-details">
            <summary>Настройки модели</summary>
            {models.isPending ? (
              <Loading />
            ) : (
              <label>
                Метод
                <select
                  aria-label="Метод распознавания"
                  value={selected[0] ?? ""}
                  onChange={(event) => changeModels([event.target.value])}
                >
                  {archived.data && !models.data?.some(item => item.model_id === archived.data.model_id) && (
                    <option value={archived.data.model_id} disabled>{archived.data.model_id} · сохранённая модель</option>
                  )}
                  {models.data?.map((item) => (
                    <option
                      key={item.model_id}
                      value={item.model_id}
                      disabled={!item.ready}
                    >
                      {item.model_id} · v{item.version ?? "—"}
                      {!item.ready ? " · недоступна" : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {models.data
              ?.filter((item) => !item.ready)
              .map((item) => (
                <p className="muted" key={item.model_id}>
                  {item.model_id}: {item.unavailable_reason ?? "Модель не обучена"}
                  {item.diagnostic_code && <> ({item.diagnostic_code})</>}
                </p>
              ))}
            {selected[0] && <Link className="library-jump" to={`/methods?model=${encodeURIComponent(selected[0])}`}
              state={{ returnTo: "/analysis" + (search.size ? "?" + search : "") }}>
              <Icon name="info" size={16} />Как устроен этот метод
            </Link>}
            <details className="control-details">
              <summary>Сравнить несколько моделей</summary>
              {models.data
                ?.filter((item) => item.ready)
                .map((item) => (
                  <label className="check" key={item.model_id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(item.model_id)}
                      onChange={(event) => changeModels(event.target.checked
                        ? [...selected, item.model_id]
                        : selected.filter(model => model !== item.model_id)
                      )}
                    />
                    {item.model_id} · v{item.version}
                  </label>
                ))}
            </details>
            <details className="control-details">
              <summary>Область применения моделей</summary>
              {selected.map((model) => {
                const item = models.data?.find((entry) => entry.model_id === model);
                return item ? (
                  <p key={model} className="muted">
                    {item.model_id}: {item.data_source} ·{" "}
                    {item.score_kind ?? "Оценка недоступна"}
                    <br />
                    Область: {item.applicability}
                  </p>
                ) : null;
              })}
              {!selected.length && <p className="muted">Модель пока не выбрана.</p>}
            </details>
          </details>
        </section>}
        {spectrum.data && <section className="control-section sample-compare">
          <h2>Сравнить образец</h2>
          <p>Наложите второй сигнал на этот спектр и измерьте разность в общей полосе.</p>
          <Link className="button" to={`/compare?a=${id}`}><Icon name="layers" size={17} />Выбрать второй спектр</Link>
        </section>}
      </aside>
      <div className="main-column">
        <section className="panel spectrum-panel">
          {spectrum.data && (
            <header className="instrument-heading">
              <div>
                <SpectrumSource spectrum={spectrum.data} />
                <h2>{spectrum.data.measurement_metadata?.sample_id || "Эмиссионный спектр"}</h2>
              </div>
              <button type="button" className="open-presentation" aria-haspopup="dialog"
                onClick={event => { event.currentTarget.focus(); onPresentationChange(true); }}>
                <Icon name="projector" size={18} />Режим показа
              </button>
            </header>
          )}
          <ErrorNotice error={spectrum.error} />
          {spectrum.error && (
            <button onClick={() => void spectrum.refetch()}>
              Повторить загрузку
            </button>
          )}
          {id && spectrum.isPending ? (
            <Loading>Загрузка спектра…</Loading>
          ) : spectrum.data ? (
            <>
              {spectrum.data.origin === "uploaded" && (
                <p className="notice measured-model-notice" role="note">
                  <Icon name="info" size={18} />
                  <span>
                    Модели распознавания на этом экране обучены на синтетике. На реальных спектрах
                    ChemCam они почти не находят Mg и Fe и могут ошибаться. Исходный CCS-файл
                    ChemCam откройте в <Link to="/series">«Сериях»</Link>: там на одном экране
                    отбраковка выстрелов, элементы по приборному профилю и оксиды. Для CSV из двух
                    колонок есть <Link to="/measured">раздел «Измерения»</Link>.
                  </span>
                </p>
              )}
              <SpectrumChart
                key={id}
                spectrum={spectrum.data}
                prediction={result}
                selectedLine={selectedLine} onSelectLine={setSelectedLine}
                medium={medium}
                units={capabilities.data?.spectrum.units}
              />
              <SpectrumMetadata key={`metadata-${id}`} spectrum={spectrum.data} />
            </>
          ) : (
            !id && <AnalysisWelcome onDemo={() => demo.mutate()} loading={demo.isPending}
              disabled={!capabilities.data} error={demo.error} />
          )}
        </section>
        {presenting && spectrum.data && <SpectrumPresentation
          spectrum={spectrum.data} prediction={result} modelId={result?.model_id ?? ready[0]}
          busy={recognizing} error={primaryPrediction?.error ?? models.error}
          selectedLine={selectedLine} onSelectLine={setSelectedLine}
          onRecognize={recognize} onExit={() => onPresentationChange(false)}
        />}
        {spectrum.data ? (
          <AnalysisTabs tab={tab} onChange={onTabChange}
            detected={result?.detected_elements.length}
            result={<>
        {attempt && ready.length > 1 && (
          <p className="notice">
            Сравнивайте обнаруженный состав. Оценки разных типов имеют
            собственные шкалы; их нельзя усреднять или ранжировать как общую
            уверенность.
          </p>
        )}
        {resultQueries.map((query, index) => (
            <section
              className="panel result"
              id={index === 0 ? "recognition-results" : undefined}
              aria-label={
                index === 0
                  ? "Результат распознавания"
                  : `Результат ${resultModels[index]}`
              }
              key={resultModels[index]}
            >
              <div className="panel-heading result-heading">
                <h2>Оценки и пороги</h2>
                <span className="tag result-method">{resultModels[index]}</span>
              </div>
              {query.isFetching && (
                <Loading>{attempt ? "Модель обрабатывает спектр…" : "Загрузка сохранённого результата…"}</Loading>
              )}
              <ErrorNotice error={query.error} />
              {query.error && (
                <button onClick={() => void query.refetch()}>
                  {attempt ? `Повторить ${resultModels[index]}` : "Повторить загрузку результата"}
                </button>
              )}
              {query.data && <PredictionResult result={query.data} />}
            </section>
          ))}
        {!resultQueries.length && (
          <div className="analysis-tab-empty">
            <Icon name="play" size={18} />
            <p>Запустите распознавание в панели «Распознавание»: здесь появятся оценки, пороги и решение по каждому элементу.</p>
          </div>
        )}
            </>}
            diagnostics={<SpectrumDiagnostics key={id} spectrumId={id}
              wavelengthNm={spectrum.data.wavelength_nm} intensity={spectrum.data.intensity}
              medium={spectrum.data.parameters.wavelength_medium === "air" ? "air" : "vacuum"} />}
            library={<div id="spectrum-library"><SpectrumLibrary activeId={id || undefined} /></div>}
          />
        ) : (
          <div id="spectrum-library"><SpectrumLibrary activeId={id || undefined} /></div>
        )}
      </div>
    </div>
    </>
  );
}
type AnalysisTab = "result" | "diagnostics" | "library";
const analysisTabs: [AnalysisTab, string][] = [
  ["result", "Результат"],
  ["diagnostics", "Диагностика"],
  ["library", "Библиотека"],
];

/** Everything below the spectrum lives in tabs, so the spectrum stays the page's anchor. */
function AnalysisTabs({ tab, onChange, detected, result, diagnostics, library }: {
  tab: AnalysisTab;
  onChange: (tab: AnalysisTab) => void;
  detected?: number;
  result: ReactNode;
  diagnostics: ReactNode;
  library: ReactNode;
}) {
  const panels: Record<AnalysisTab, ReactNode> = { result, diagnostics, library };
  const focusTab = (index: number) => {
    const [key] = analysisTabs[(index + analysisTabs.length) % analysisTabs.length];
    onChange(key);
    document.getElementById(`analysis-tab-${key}`)?.focus();
  };
  return (
    <section className="analysis-tabs" aria-label="Результаты и инструменты">
      <div className="view-tabs analysis-tablist" role="tablist" aria-label="Разделы анализа">
        {analysisTabs.map(([key, label], index) => (
          <button key={key} type="button" role="tab" id={`analysis-tab-${key}`}
            aria-selected={tab === key} aria-controls={`analysis-panel-${key}`} tabIndex={tab === key ? 0 : -1}
            onClick={() => onChange(key)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") { event.preventDefault(); focusTab(index + 1); }
              if (event.key === "ArrowLeft") { event.preventDefault(); focusTab(index - 1); }
              if (event.key === "Home") { event.preventDefault(); focusTab(0); }
              if (event.key === "End") { event.preventDefault(); focusTab(analysisTabs.length - 1); }
            }}>
            {label}
            {key === "result" && detected != null && <span className="tab-count" aria-label={`найдено элементов: ${detected}`}>{detected}</span>}
          </button>
        ))}
      </div>
      {analysisTabs.map(([key]) => (
        <div key={key} role="tabpanel" id={`analysis-panel-${key}`} aria-labelledby={`analysis-tab-${key}`}
          className="analysis-tabpanel" hidden={tab !== key}>
          {panels[key]}
        </div>
      ))}
    </section>
  );
}

function SpectrumMetadata({ spectrum }: { spectrum: Spectrum; }) {
  const client = useQueryClient();
  const [metadata, setMetadata] = useState<MeasurementMetadata>(
    spectrum.measurement_metadata ?? {},
  );
  const save = useMutation({
    mutationFn: () => api.metadata(spectrum.spectrum_id, metadata),
    onSuccess: (data) => {
      client.setQueryData(["spectrum", spectrum.spectrum_id], data);
      void client.invalidateQueries({ queryKey: ["spectra"] });
    },
  });
  const exportSpectrum = useMutation({
    mutationFn: (format: string) =>
      api.export("spectra", spectrum.spectrum_id, format),
  });
  return (
    <>
      <details className="source-details spectrum-files">
        <summary>Данные спектра и экспорт</summary>
        <dl className="metadata">
          <dt>ID спектра</dt><dd className="mono">{spectrum.spectrum_id}</dd>
          <dt>Справочник</dt><dd>{spectrum.reference_source}</dd>
          <dt>Число точек</dt><dd>{spectrum.wavelength_nm.length.toLocaleString("ru")}</dd>
          <dt>Шкала</dt><dd>{spectrum.parameters.wavelength_medium === "air" ? "Воздух" : "Вакуум"} · нм</dd>
          <dt>SNR</dt><dd>{spectrum.origin === "uploaded" ? "Неизвестен"
            : spectrum.parameters.noise_model === "poisson_read" ? "Пуассоновский шум и шум считывания"
            : spectrum.parameters.snr_db == null ? "Без шума" : `${spectrum.parameters.snr_db} дБ`}</dd>
        </dl>
        <form
          className="metadata-form"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {(
            [
              ["sample_id", "Образец"],
              ["instrument_id", "Прибор"],
              ["session_id", "Сессия"],
              ["calibration", "Калибровка"],
              ["notes", "Примечания"],
            ] as const
          ).map(([field, label]) => (
            <label key={field}>
              {label}
              <input
                type="text"
                maxLength={
                  field === "notes"
                    ? 4000
                    : field === "calibration"
                      ? 2000
                      : 200
                }
                value={metadata[field] ?? ""}
                onChange={(e) => {
                  setMetadata({ ...metadata, [field]: e.target.value || null });
                  save.reset();
                }}
              />
            </label>
          ))}
          <button disabled={save.isPending}>Сохранить метаданные</button>
          {save.isSuccess && <p role="status">Метаданные сохранены.</p>}
          <ErrorNotice error={save.error} />
        </form>
        <div className="actions">
          <button
            disabled={exportSpectrum.isPending}
            onClick={() => exportSpectrum.mutate("zip")}
          >
            <Icon name="download" />
            Экспорт исследования ZIP
          </button>
          <button
            disabled={exportSpectrum.isPending}
            onClick={() => exportSpectrum.mutate("csv")}
          >
            <Icon name="download" />
            Экспорт спектра CSV
          </button>
        </div>
        <ErrorNotice error={exportSpectrum.error} />
      </details>
    </>
  );
}
function PredictionResult({ result }: { result: Prediction; }) {
  const exported = useMutation({
    mutationFn: async () => {
      if (result.prediction_id)
        await api.export("predictions", result.prediction_id, "json");
      else
        download(
          "spectralab-result.json",
          JSON.stringify(result, null, 2),
          "application/json",
        );
    },
  });
  return (
    <>
      {result.detected_elements.length === 0 && <p>Поддерживаемые элементы не обнаружены.</p>}
      <ElementDecisionTable result={result} />
      <p className="score-explanation">
        Тип оценки · <code>{result.score_kind}</code>.{" "}
        {result.calibrated
          ? "Параметры калибровки указаны в описании модели."
          : "Для этой модели вероятность присутствия не калибрована."}
      </p>
      {result.prediction_id && result.score_kind === "nnls_coefficient_times_fit_quality"
        && <NnlsAssembly key={`assembly-${result.prediction_id}`} predictionId={result.prediction_id} />}
      <ModelExplanation key={result.prediction_id ?? result.model_id} result={result} />
      <details className="source-details">
        <summary>Модель и происхождение результата</summary>
        <dl className="metadata">
          <dt>Модель</dt><dd>{result.model_id} · v{result.model_version}</dd>
          <dt>Справочник</dt><dd>{result.reference_source}</dd>
          <dt>Время обработки</dt><dd>{result.processing_time_ms.toFixed(1)} ms</dd>
        </dl>
      </details>
      {result.warnings.length > 0 && (
        <div className="result-interpretation warning" role="note" aria-label="Как читать результат">
          <h3>Как читать результат</h3>
          <ul>
            {result.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
          </ul>
        </div>
      )}
      <button disabled={exported.isPending} onClick={() => exported.mutate()}>
        <Icon name="download" />
        Экспорт результата JSON
      </button>
      <ErrorNotice error={exported.error} />
    </>
  );
}
