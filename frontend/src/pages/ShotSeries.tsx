import { SpectrumDiagnostics } from "../components/SpectrumDiagnostics";
import { useId, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  api,
  parseSeriesCsvPreview,
  type ParsedSeriesPreview,
  type SeriesAnalysisRequestJson,
  type SeriesAnalysisResponse,
} from "../api/client";
import { ErrorNotice, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { SeriesChart } from "../components/SeriesChart";
import { realSample, loadRealSample } from "../lib/realSample";
import { SeriesProfileCard } from "../components/SeriesProfileCard";
import "./ShotSeries.css";
import { HoldToConfirmButton } from "../components/HoldToConfirmButton";
import { EmissionGlyph } from "../components/EmissionGlyph";

const REASON_LABELS: Record<string, string> = {
  saturated: "Насыщение детектора",
  low_snr: "Слабый сигнал",
  shape_outlier: "Не похож на остальные",
  zero_dynamic_range: "Нет сигнала",
};

const DEMO_SERIES_CSV = `# Synthetic demonstration only; not a real ChemCam measurement
# NSHOTS=9
# wave,shot1,shot2,shot3,shot4,shot5,shot6,shot7,shot8,shot9,median,mean
500.0,0,0,0,0,0,1,2,1,1,0,0
500.1,0,0,0,0,0,1,2,100,1,0,0
500.2,0,0,0,0,0,2,4,2,1,0,0
500.3,0,0,0,0,0,3,6,3,1,0,0
500.4,0,0,0,0,0,5,10,5,1,0,0
500.5,0,0,0,0,0,8,16,8,1,0,0
500.6,0,0,0,0,0,5,10,5,1,0,0
500.7,0,0,0,0,0,3,6,3,1,0,0
500.8,0,0,0,0,0,2,4,2,1,0,0
500.9,0,0,0,0,0,1,2,1,1,0,0
501.0,0,0,0,0,0,1,2,1,1,0,0`;

const DEMO_METADATA = {
  schema_version: 1,
  measurement_id: "synthetic-shot-series-demo",
  physical_sample_id: "synthetic-material-demo",
  family_id: "synthetic-family-demo",
  session_id: "synthetic-session-demo",
  instrument_id: "synthetic-fixture-only",
};

/** The server names what the visitor left empty "unspecified-…". */
const given = (value: unknown) => typeof value === "string" && value && !value.startsWith("unspecified-") ? value : undefined;
const EMPTY_METADATA = { measurement_id: "", physical_sample_id: "", family_id: "", session_id: "", instrument_id: "" };

export function ShotSeries() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlSeriesId = searchParams.get("series") ?? "";

  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvContent, setCsvContent] = useState<string>("");
  const [parsedPreview, setParsedPreview] = useState<ParsedSeriesPreview | null>(null);
  const [discardFirstShots, setDiscardFirstShots] = useState<number>(5);
  const [minSnr, setMinSnr] = useState<number>(3.0);
  const [minAcceptedShots, setMinAcceptedShots] = useState<number>(2);
  const [saturationCeiling, setSaturationCeiling] = useState<string>("");
  const [outlierMadZ, setOutlierMadZ] = useState<number>(6.0);

  const [axisMedium, setAxisMedium] = useState("vacuum");
  const [measurementId, setMeasurementId] = useState<string>("");
  const [physicalSampleId, setPhysicalSampleId] = useState<string>("");
  const [familyId, setFamilyId] = useState<string>("");
  const [sessionId, setSessionId] = useState<string>("");
  const [instrumentId, setInstrumentId] = useState<string>("");

  const [activeShotNumber, setActiveShotNumber] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const discardInputId = useId();
  const minSnrInputId = useId();
  const minAcceptedInputId = useId();
  const saturationInputId = useId();
  const outlierInputId = useId();

  // Query existing series by ID from URL
  const seriesQuery = useQuery({
    queryKey: ["seriesDetail", urlSeriesId],
    queryFn: ({ signal }) => api.series(urlSeriesId, { signal }),
    enabled: Boolean(urlSeriesId),
    retry: false,
  });

  // Query series list for history
  const seriesListQuery = useQuery({
    queryKey: ["seriesList"],
    queryFn: ({ signal }) => api.seriesList({ signal, limit: 15 }),
  });

  const resetPolicy = () => {
    setDiscardFirstShots(5);
    setMinSnr(3.0);
    setMinAcceptedShots(2);
    setSaturationCeiling("");
    setOutlierMadZ(6.0);
    setAxisMedium("vacuum");
  };

  const fillMetadata = (metadata: typeof realSample.metadata) => {
    setMeasurementId(metadata.measurement_id);
    setPhysicalSampleId(metadata.physical_sample_id);
    setFamilyId(metadata.family_id);
    setSessionId(metadata.session_id);
    setInstrumentId(metadata.instrument_id);
  };

  // Keep the form in step with the bundled measurement, so it can be re-run with another QC policy.
  const fillRealSample = async (file: File) => {
    const text = await file.text();
    if (fileInputRef.current) fileInputRef.current.value = "";
    resetPolicy();
    fillMetadata(realSample.metadata);
    setCsvFile(file);
    setCsvContent(text);
    const preview = parseSeriesCsvPreview(text);
    setParsedPreview(preview);
    return preview;
  };

  // Analyze mutation
  const analyzeMutation = useMutation({
    mutationFn: async (source: "form" | "real") => {
      setErrorMessage(null);
      if (source === "real") {
        const file = await loadRealSample();
        const preview = await fillRealSample(file);
        const formData = new FormData();
        formData.append("file", file);
        formData.append("metadata", JSON.stringify({ ...realSample.metadata, axis: { medium: "vacuum" } }));
        return { series: await api.analyzeSeries(formData), preview };
      }
      let body: FormData | SeriesAnalysisRequestJson;

      const meta: Record<string, unknown> = { axis: { medium: axisMedium } };
      if (measurementId.trim()) meta.measurement_id = measurementId.trim();
      if (physicalSampleId.trim()) meta.physical_sample_id = physicalSampleId.trim();
      if (familyId.trim()) meta.family_id = familyId.trim();
      if (sessionId.trim()) meta.session_id = sessionId.trim();
      if (instrumentId.trim()) meta.instrument_id = instrumentId.trim();

      const satVal = saturationCeiling.trim() ? Number(saturationCeiling.trim()) : undefined;

      if (csvFile) {
        const formData = new FormData();
        formData.append("file", csvFile);
        formData.append("discard_first_shots", String(discardFirstShots));
        formData.append("min_snr", String(minSnr));
        formData.append("min_accepted_shots", String(minAcceptedShots));
        formData.append("outlier_mad_z", String(outlierMadZ));
        if (satVal !== undefined && Number.isFinite(satVal)) {
          formData.append("saturation_ceiling", String(satVal));
        }
        if (Object.keys(meta).length > 0) {
          formData.append("metadata", JSON.stringify(meta));
        }
        body = formData;
      } else if (csvContent.trim()) {
        body = {
          csv_content: csvContent,
          metadata: Object.keys(meta).length > 0 ? meta : null,
          discard_first_shots: discardFirstShots,
          min_snr: minSnr,
          min_accepted_shots: minAcceptedShots,
          saturation_ceiling: satVal ?? null,
          outlier_mad_z: outlierMadZ,
        };
      } else {
        throw new Error("Выберите CSV-файл или загрузите демо-набор выстрелов.");
      }

      return { series: await api.analyzeSeries(body), preview: parsedPreview };
    },
    onSuccess: ({ series }) => {
      setSearchParams({ series: series.series_id });
      void seriesListQuery.refetch();
    },
    onError: (err: Error) => {
      setErrorMessage(err.message || "Ошибка при анализе серии.");
    },
  });

  // Load demo series
  const handleLoadDemo = () => {
    setErrorMessage(null);
    setCsvFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setCsvContent(DEMO_SERIES_CSV);
    resetPolicy();
    fillMetadata(DEMO_METADATA);
    try {
      const parsed = parseSeriesCsvPreview(DEMO_SERIES_CSV);
      setParsedPreview(parsed);
    } catch {
      setParsedPreview(null);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setErrorMessage(null);
    // The form has no instrument field: a value here belongs to a bundled example, not to this file.
    if (instrumentId) fillMetadata(EMPTY_METADATA);
    if (!file) {
      setCsvFile(null);
      setParsedPreview(null);
      return;
    }
    setCsvFile(file);
    try {
      const text = await file.text();
      setCsvContent(text);
      const parsed = parseSeriesCsvPreview(text);
      setParsedPreview(parsed);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Не удалось разобрать CSV файл";
      setErrorMessage(msg);
      setParsedPreview(null);
    }
  };

  const handleStartNew = () => {
    setSearchParams({});
    fillMetadata(EMPTY_METADATA);
    setCsvFile(null);
    setCsvContent("");
    setParsedPreview(null);
    setErrorMessage(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    analyzeMutation.reset();
  };

  const handleDeleteSeries = async (id: string) => {
    try {
      await api.deleteSeries(id);
      if (urlSeriesId === id) {
        handleStartNew();
      }
      void seriesListQuery.refetch();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Ошибка при удалении серии";
      setErrorMessage(msg);
    }
  };

  const activeSeries: SeriesAnalysisResponse | undefined =
    seriesQuery.data ?? (analyzeMutation.data?.series.series_id === urlSeriesId ? analyzeMutation.data.series : undefined);
  // Single shots come from the local file, so draw them only on the series computed from it.
  const shotPreview =
    analyzeMutation.data?.series.series_id === activeSeries?.series_id ? analyzeMutation.data?.preview : undefined;

  // Matched by file hash, so an edited file never gets the certified composition.
  const isRealSample = activeSeries?.measurement?.input_sha256 === realSample.inputSha256;

  const rejectedCount = useMemo(() => {
    if (!activeSeries) return 0;
    return activeSeries.shots.filter((s) => s.status === "rejected_quality").length;
  }, [activeSeries]);

  const exampleButtons = <>
    <button type="button" className={activeSeries ? undefined : "primary"} disabled={analyzeMutation.isPending} onClick={() => analyzeMutation.mutate("real")}>
      <Icon name="spectrum" size={17} />
      Реальный образец
    </button>
    <button type="button" onClick={handleLoadDemo} disabled={analyzeMutation.isPending} id="load-demo-series-button" className="button">
      <Icon name="flask" size={17} />
      Демо-серия
    </button>
  </>;

  return (
    <>
      <header className="page-title">
        <div>
          <h1>Серии выстрелов и контроль качества</h1>
          <p>
            Прибор стреляет лазером в одну точку много раз. Здесь отбираются годные выстрелы, а по ним определяются
            элементы и состав образца.
          </p>
        </div>
        <div className="measured-page-actions">
          {activeSeries && <>
            <button type="button" onClick={handleStartNew} id="new-series-button">
              <Icon name="plus" size={17} />
              Новая серия
            </button>
            {exampleButtons}
          </>}
        </div>
      </header>

      <div className="workspace measured-workspace">
        {/* Панель параметров */}
        <aside className="panel measured-controls" aria-label="Параметры серии выстрелов">
          <div className="panel-heading">
            <h2>Свой файл</h2>
            <Icon name="series" />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              analyzeMutation.mutate("form");
            }}
            noValidate
          >
            <fieldset className="measured-fieldset" disabled={analyzeMutation.isPending}>
              <section className="measured-form-section">
                <div className="field-group">
                  <label className="upload-zone">
                    <Icon name="upload" />
                    <strong>CSV со всеми выстрелами</strong>
                    <span className="muted">{csvFile?.name ?? "Нажмите или перетащите файл сюда"}</span>
                    <input
                      ref={fileInputRef}
                      id="series-file-input"
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleFileChange}
                    />
                  </label>
                  {parsedPreview && (
                    <div className="field-hint">
                      Обнаружено: {parsedPreview.shotCount} выстрелов, {parsedPreview.pointCount} точек ({parsedPreview.minWavelength}–{parsedPreview.maxWavelength} нм)
                    </div>
                  )}
                  {csvContent && !csvFile && (
                    <div className="badge badge-info">
                      Используется демо-набор (9 выстрелов)
                    </div>
                  )}
                  {csvFile && measurementId === realSample.metadata.measurement_id && instrumentId && (
                    <div className="badge badge-info">Реальный образец {realSample.name}</div>
                  )}
                </div>
              </section>

              <details className="measured-optional">
                <summary>Как отбирать выстрелы</summary>
                <p className="field-hint">
                  Обычные значения уже заданы. Пересвеченные, слабые и непохожие на остальные выстрелы отбрасываются,
                  по годным строится медианный спектр и разброс MAD.
                </p>
                <div className="field-group">
                  <label htmlFor={discardInputId}>Пропуск первых выстрелов (зачистка)</label>
                  <input
                    id={discardInputId}
                    type="number"
                    min="0"
                    value={discardFirstShots}
                    onChange={(e) => setDiscardFirstShots(Math.max(0, parseInt(e.target.value) || 0))}
                  />
                  <span className="field-hint">Лазерная зачистка пыли с поверхности образца (обычно 5)</span>
                </div>

                <div className="field-group">
                  <label htmlFor={minSnrInputId}>Минимальное отношение сигнал/шум</label>
                  <input
                    id={minSnrInputId}
                    type="number"
                    step="0.5"
                    min="0"
                    value={minSnr}
                    onChange={(e) => setMinSnr(Math.max(0, parseFloat(e.target.value) || 0))}
                  />
                  <span className="field-hint">Выстрелы слабее этого порога отбрасываются</span>
                </div>

                <div className="field-group">
                  <label htmlFor={minAcceptedInputId}>Минимум годных выстрелов</label>
                  <input
                    id={minAcceptedInputId}
                    type="number"
                    min="1"
                    value={minAcceptedShots}
                    onChange={(e) => setMinAcceptedShots(Math.max(1, parseInt(e.target.value) || 1))}
                  />
                  <span className="field-hint">Если годных меньше, медиана не строится</span>
                </div>

                <div className="field-group">
                  <label htmlFor={outlierInputId}>Порог непохожести выстрела</label>
                  <input
                    id={outlierInputId}
                    type="number"
                    step="0.5"
                    min="1"
                    value={outlierMadZ}
                    onChange={(e) => setOutlierMadZ(Math.max(1, parseFloat(e.target.value) || 1))}
                  />
                  <span className="field-hint">Во сколько MAD форма может отличаться от типичной</span>
                </div>

                <div className="field-group">
                  <label htmlFor={saturationInputId}>Порог насыщения детектора (не обязательно)</label>
                  <input
                    id={saturationInputId}
                    type="number"
                    placeholder="Не задан"
                    value={saturationCeiling}
                    onChange={(e) => setSaturationCeiling(e.target.value)}
                  />
                  <span className="field-hint">Интенсивность, выше которой прибор пересвечен</span>
                </div>
              </details>

              <details className="measured-optional">
                <summary>Шкала и описание образца</summary>
                <label className="field-group">Шкала длин волн
                  <select value={axisMedium} onChange={e => setAxisMedium(e.target.value)}>
                    <option value="vacuum">Вакуум (нм)</option>
                    <option value="air">Воздух (нм)</option>
                  </select>
                </label>
                <div className="field-group">
                  <label htmlFor="series-meas-id">ID измерения</label>
                  <input
                    id="series-meas-id"
                    type="text"
                    placeholder="Например, ChemCam_Sol0123"
                    value={measurementId}
                    onChange={(e) => setMeasurementId(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="series-sample-id">Физический образец</label>
                  <input
                    id="series-sample-id"
                    type="text"
                    placeholder="Образец / мишень"
                    value={physicalSampleId}
                    onChange={(e) => setPhysicalSampleId(e.target.value)}
                  />
                </div>
              </details>

              <div className="form-actions">
                <button
                  type="submit"
                  className="primary full"
                  disabled={analyzeMutation.isPending || (!csvFile && !csvContent.trim())}
                >
                  {analyzeMutation.isPending ? "Обработка серии…" : "Анализировать серию"}
                </button>
              </div>
            </fieldset>
          </form>
        </aside>

        {/* Основная рабочая область */}
        <section className="measured-results" aria-label="Результаты контроля качества серии">
          {errorMessage && !analyzeMutation.isError && (
            <ErrorNotice error={new Error(errorMessage)} id="series-client-error" />
          )}
          {analyzeMutation.isError && <ErrorNotice error={analyzeMutation.error} id="series-api-error" />}
          {seriesQuery.isError && <ErrorNotice error={seriesQuery.error} id="series-query-error" />}

          {analyzeMutation.isPending && (
            <div className="panel center-state">
              <Loading>Выполняется проверка качества выстрелов и расчет медианного спектра…</Loading>
            </div>
          )}

          {!activeSeries && !analyzeMutation.isPending && (
            <div className="panel empty">
              <div className="empty-symbol" aria-hidden="true"><EmissionGlyph /></div>
              <h2>Серия выстрелов не загружена</h2>
              <p>
                Начните с реального образца: это настоящее измерение стандарта {realSample.name}, состав которого известен,
                поэтому ответ модели можно сверить. Демо-серия — короткий синтетический пример, где часть выстрелов
                бракуется.
              </p>
              <div className="actions">{exampleButtons}</div>
            </div>
          )}

          {activeSeries && (
            <div className="stack" id="series-result-view">
              {/* Сводка качества */}
              <div className="panel">
                <div className="panel-heading">
                  <div className="module-title">
                    <h2>Сводка качества серии</h2>
                    <span
                      className={`badge ${
                        activeSeries.status === "completed" ? "badge-success" : "badge-danger"
                      }`}
                    >
                      {activeSeries.status === "completed" ? "Обработана" : "Недостаточно выстрелов"}
                    </span>
                  </div>
                  <span className="mono muted text-xs">
                    ID: {activeSeries.series_id}
                  </span>
                </div>

                <div className="metric-grid">
                  <div className="metric-box">
                    <div className="metric-label">Всего выстрелов</div>
                    <div className="metric-value">{activeSeries.shot_count}</div>
                  </div>
                  <div className="metric-box">
                    <div className="metric-label">Годных</div>
                    <div className="metric-value status-success">
                      {activeSeries.accepted_shot_count}
                    </div>
                  </div>
                  <div className="metric-box">
                    <div className="metric-label">Отброшено</div>
                    <div className={`metric-value ${rejectedCount > 0 ? "status-danger" : "is-empty"}`}>
                      {rejectedCount}
                    </div>
                  </div>
                  <div className="metric-box">
                    <div className="metric-label">Пропущено при зачистке</div>
                    <div className="metric-value">{activeSeries.discard_first_shots}</div>
                  </div>
                </div>

                {activeSeries.measurement && (
                  <div className="cluster text-small text-muted">
                    <span>Образец: <strong>{given(activeSeries.measurement.physical_sample_id) ?? "не указан"}</strong></span>
                    <span aria-hidden="true">·</span>
                    <span>Сессия: <strong>{given(activeSeries.measurement.session_id) ?? "не указана"}</strong></span>
                  </div>
                )}
              </div>

              {isRealSample && (
                <div className="notice" role="note" data-testid="real-sample-note">
                  <Icon name="info" />
                  <div>
                    <strong>Реальное измерение стандарта {realSample.name}</strong>
                    <p>
                      Исходный файл ChemCam из архива NASA PDS, снят на наземном стенде 28 июня 2019 года. Модель оксидов
                      на этом образце не обучали. В разделе «Состав оксидов» рядом с оценкой показан паспортный состав.
                    </p>
                    <p>
                      Образец выбран для показа: здесь модель оценила все шесть оксидов. При проверке у 40 стандартов из 71
                      не хватало хотя бы одной оценки. О точности судите по{" "}
                      <Link to="/methods#assay-check">результатам на всех стандартах</Link>. Профиль элементов, наоборот, обучали
                      в том числе на этом измерении: найденные здесь элементы ничего не говорят о его точности.{" "}
                      <a href={realSample.sourceUrl} target="_blank" rel="noreferrer">Источник файла</a>
                    </p>
                  </div>
                </div>
              )}

              {/* Интерактивный график серии */}
              <div className="panel">
                <div className="panel-heading">
                  <h2>Спектральный профиль серии</h2>
                  <span className="muted">
                    Медиана, разброс и отдельные выстрелы
                  </span>
                </div>
                <SeriesChart
                  aggregate={activeSeries.aggregate}
                  shots={activeSeries.shots}
                  previewShots={shotPreview?.previewShots}
                  previewWavelengths={shotPreview?.previewWavelengths}
                  activeShotNumber={activeShotNumber}
                />
              </div>

              <SeriesProfileCard key={`profile-${activeSeries.series_id}`} seriesId={activeSeries.series_id}
                recordedInstrument={typeof activeSeries.measurement?.instrument_id === "string" ? activeSeries.measurement.instrument_id : undefined} />

              {/* Физическая диагностика плазмы по агрегированному спектру */}
              {activeSeries.aggregate && activeSeries.aggregate.length >= 10 && (
                <SpectrumDiagnostics key={activeSeries.series_id} seriesId={activeSeries.series_id}
                  certified={isRealSample ? realSample : undefined}
                  wavelengthNm={activeSeries.aggregate.map(p => p.wavelength_nm)}
                  intensity={activeSeries.aggregate.map(p => p.intensity)}
                  medium={(activeSeries.measurement?.axis as { medium?: string } | undefined)?.medium === "air" ? "air" : "vacuum"} />
              )}

              {/* Таблица контроля качества по каждому выстрелу */}
              <div className="panel">
                <div className="panel-heading">
                  <h2>Проверка каждого выстрела</h2>
                  <span className="muted">
                    Наведите на строку для выделения выстрела на графике
                  </span>
                </div>

                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Выстрел</th>
                        <th>Статус</th>
                        <th>Сигнал/шум</th>
                        <th>Отличие формы</th>
                        <th>Почему отброшен</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeSeries.shots.map((shot) => {
                        const isRejected = shot.status === "rejected_quality";
                        const isActive = activeShotNumber === shot.shot_number;
                        return (
                          <tr
                            key={shot.shot_number}
                            className={isActive ? "series-row is-active" : "series-row"}
                            onMouseEnter={() => setActiveShotNumber(shot.shot_number)}
                            onMouseLeave={() => setActiveShotNumber(null)}
                          >
                            <td className="mono">
                              <strong>{shot.shot_number}</strong>
                            </td>
                            <td>
                              <span
                                className={`badge ${
                                  !isRejected ? "badge-success" : "badge-danger"
                                }`}
                              >
                                {!isRejected ? "Принят" : "Отклонён"}
                              </span>
                            </td>
                            <td className="mono">
                              {shot.snr !== null ? shot.snr.toFixed(2) : "—"}
                            </td>
                            <td className="mono">
                              {shot.normalised_shape_distance !== null
                                ? shot.normalised_shape_distance.toFixed(4)
                                : "—"}
                            </td>
                            <td>
                              {shot.reasons.length > 0 ? (
                                <div className="cluster">
                                  {shot.reasons.map((r) => (
                                    <span key={r} className="badge badge-warning" title={r}>
                                      {REASON_LABELS[r] ?? r}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Экспорт артефактов и квитанций */}
              <div className="panel">
                <div className="panel-heading">
                  <h2>Скачать результаты</h2>
                  <Icon name="download" />
                </div>
                <p className="muted">
                  Контрольные суммы SHA-256 всех файлов записаны в receipt.json.
                </p>

                <div className="export-actions">
                  <button
                    type="button"
                    className="button"
                    onClick={() => api.downloadSeriesFile(activeSeries.series_id, "receipt.json")}
                  >
                    <Icon name="file" size={16} />
                    Скачать receipt.json
                  </button>

                  {activeSeries.outputs?.["aggregate.csv"] && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => api.downloadSeriesFile(activeSeries.series_id, "aggregate.csv")}
                    >
                      <Icon name="download" size={16} />
                      Скачать aggregate.csv
                    </button>
                  )}

                  {activeSeries.outputs?.["dispersion.csv"] && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => api.downloadSeriesFile(activeSeries.series_id, "dispersion.csv")}
                    >
                      <Icon name="download" size={16} />
                      Скачать dispersion.csv
                    </button>
                  )}

                  {activeSeries.outputs?.["metadata.json"] && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => api.downloadSeriesFile(activeSeries.series_id, "metadata.json")}
                    >
                      <Icon name="file" size={16} />
                      Скачать metadata.json
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* История серий */}
          {seriesListQuery.data && seriesListQuery.data.items.length > 0 && (
            <div className="panel series-history">
              <div className="panel-heading">
                <h2>Недавние серии измерений</h2>
                <span className="muted">
                  Всего сохранено: {seriesListQuery.data.total}
                </span>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>ID серии</th>
                      <th>Дата</th>
                      <th>Статус</th>
                      <th>Принято / Всего</th>
                      <th>Образец</th>
                      <th>Действия</th>
                    </tr>
                  </thead>
                  <tbody>
                    {seriesListQuery.data.items.map((item) => (
                      <tr key={item.series_id}>
                        <td className="mono">
                          <Link to={`/series?series=${item.series_id}`} className="series-id-link">
                            {item.series_id.slice(0, 12)}…
                          </Link>
                        </td>
                        <td className="muted">{item.created_at ? new Date(item.created_at).toLocaleString("ru") : "—"}</td>
                        <td>
                          <span
                            className={`badge ${
                              item.status === "completed" ? "badge-success" : "badge-danger"
                            }`}
                          >
                            {item.status === "completed" ? "Обработана" : "Мало годных выстрелов"}
                          </span>
                        </td>
                        <td className="mono">
                          {item.accepted_shot_count} / {item.shot_count}
                        </td>
                        <td>{given(item.physical_sample_id) ?? given(item.measurement_id) ?? "не указан"}</td>
                        <td>
                          <div className="cluster">
                            <Link className="button button-small" to={`/series?series=${item.series_id}`}>
                              Открыть
                            </Link>
                            <HoldToConfirmButton
                              className="button button-small"
                              label={`Удалить серию ${given(item.physical_sample_id) ?? given(item.measurement_id) ?? item.series_id}`}
                              onConfirm={() => void handleDeleteSeries(item.series_id)}
                            >
                              Удалить
                            </HoldToConfirmButton>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
