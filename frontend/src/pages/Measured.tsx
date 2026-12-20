import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  api,
  computeFileSha256,
  validateMeasuredCsv,
  type InstrumentProfileInfo,
  type MeasuredPredictionResponse,
  type ParsedMeasuredCsv,
  type Spectrum,
} from "../api/client";
import { SpectrumChart } from "../components/Chart";
import { MeasuredElementTable } from "../components/MeasuredElementTable";
import { ErrorNotice, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { EmissionGlyph } from "../components/EmissionGlyph";
import { loadRealSampleMean, realSample } from "../lib/realSample";

const mediumName = (medium: string) => medium === "air" ? "воздух" : medium === "vacuum" ? "вакуум" : medium;

/** The wavelengths come from the original file, so that file is the source of the axis. */
const exampleAxis = {
  medium: "vacuum" as const,
  source: "Столбец длин волн исходного файла ChemCam CCS, NASA PDS",
  sourceSha256: realSample.inputSha256,
};

export function Measured() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlPredictionId = searchParams.get("prediction") ?? "";

  // Profiles query
  const profilesQuery = useQuery({
    queryKey: ["instrumentProfiles"],
    queryFn: ({ signal }) => api.instrumentProfiles({ signal }),
  });

  // Prediction by ID from URL
  const predictionQuery = useQuery({
    queryKey: ["measuredPrediction", urlPredictionId],
    queryFn: ({ signal }) => api.measuredPrediction(urlPredictionId, { signal }),
    enabled: Boolean(urlPredictionId),
    retry: false,
  });

  // Form State
  const [profileId, setProfileId] = useState<string>("");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvPreview, setCsvPreview] = useState<ParsedMeasuredCsv | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [instrumentId, setInstrumentId] = useState<string>("");
  const [unitsConfirmed, setUnitsConfirmed] = useState<boolean>(false);
  const [medium, setMedium] = useState<"air" | "vacuum" | "">("");
  const [source, setSource] = useState<string>("");
  const [sourceSha256, setSourceSha256] = useState<string>("");
  const [measurementId, setMeasurementId] = useState<string>("");
  const [physicalSampleId, setPhysicalSampleId] = useState<string>("");
  const [familyId, setFamilyId] = useState<string>("");
  const [sessionId, setSessionId] = useState<string>("");

  // Validation & UI State
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [calibFileName, setCalibFileName] = useState<string>("");
  const [isCalibHashing, setIsCalibHashing] = useState<boolean>(false);
  const [lastSubmittedFingerprint, setLastSubmittedFingerprint] = useState<string>("");

  const formRef = useRef<HTMLFormElement>(null);
  const csvInput = useRef<HTMLInputElement>(null);
  const csvSequence = useRef(0);
  const sourceSequence = useRef(0);
  const [isCsvParsing, setIsCsvParsing] = useState(false);
  const [exampleReady, setExampleReady] = useState(false);
  const clearError = (key: string) => setClientErrors((previous) => {
    const next = { ...previous };
    delete next[key];
    return next;
  });

  // Accessibility unique IDs
  const profileSelectId = useId();
  const csvInputId = useId();
  const instrumentInputId = useId();
  const unitsCheckId = useId();
  const mediumSelectId = useId();
  const sourceInputId = useId();
  const sourceShaInputId = useId();
  const calibFileInputId = useId();
  const measIdInputId = useId();
  const sampleIdInputId = useId();
  const familyIdInputId = useId();
  const sessionIdInputId = useId();

  // Selected profile info
  const selectedProfile = useMemo<InstrumentProfileInfo | undefined>(() => {
    return profilesQuery.data?.find((p) => p.profile_id === profileId);
  }, [profilesQuery.data, profileId]);

  // Set default profile if only one is available and none selected yet
  useEffect(() => {
    if (!profileId && profilesQuery.data && profilesQuery.data.length > 0) {
      setProfileId(profilesQuery.data[0].profile_id);
    }
  }, [profilesQuery.data, profileId]);

  // Set by the example and dropped with its metadata, even when the visitor has edited some of the fields.
  const [isExample, setIsExample] = useState(false);
  const clearMeasurement = () => {
    setIsExample(false);
    setInstrumentId("");
    setUnitsConfirmed(false);
    setMedium("");
    setSource("");
    setSourceSha256("");
    setMeasurementId("");
    setPhysicalSampleId("");
    setFamilyId("");
    setSessionId("");
  };

  // Ignore stale reads when a second file is selected before parsing finishes.
  const handleCsvChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const sequence = ++csvSequence.current;
    const file = event.target.files?.[0];
    // What the example filled in describes another file.
    if (isExample) clearMeasurement();
    setCsvFile(file ?? null);
    setCsvPreview(null);
    setCsvError(null);
    clearError("csv");
    setIsCsvParsing(Boolean(file));
    if (!file) return;
    try {
      const parsed = await validateMeasuredCsv(file);
      if (sequence !== csvSequence.current) return;
      setCsvPreview(parsed);
    } catch (error: unknown) {
      if (sequence !== csvSequence.current) return;
      const message = error instanceof Error ? error.message : "Ошибка валидации CSV файла";
      setCsvError(message);
      setClientErrors((previous) => ({ ...previous, csv: message }));
    } finally {
      if (sequence === csvSequence.current) setIsCsvParsing(false);
    }
  };

  const handleCalibFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const sequence = ++sourceSequence.current;
    const file = event.target.files?.[0];
    setIsCalibHashing(Boolean(file));
    if (!file) return;
    setCalibFileName(file.name);
    try {
      const hash = await computeFileSha256(file);
      if (sequence !== sourceSequence.current) return;
      setSourceSha256(hash);
      clearError("sourceSha256");
    } catch {
      if (sequence !== sourceSequence.current) return;
      setClientErrors((previous) => ({ ...previous, sourceSha256: "Не удалось вычислить SHA-256 калибровочного файла." }));
    } finally {
      if (sequence === sourceSequence.current) setIsCalibHashing(false);
    }
  };

  // Submit mutation
  const analyzeMutation = useMutation({
    mutationFn: async (submittedFingerprint: string) => {
      if (!csvFile) {
        throw new Error("Необходимо выбрать CSV файл спектра.");
      }
      if (!profileId) {
        throw new Error("Необходимо выбрать приборный профиль.");
      }
      if (!instrumentId.trim()) {
        throw new Error("Необходимо указать идентификатор прибора.");
      }
      if (!unitsConfirmed) {
        throw new Error("Необходимо подтвердить единицы шкалы (нм).");
      }
      if (!medium) {
        throw new Error("Необходимо выбрать среду измерения: воздух или вакуум.");
      }
      if (!source.trim()) {
        throw new Error("Необходимо указать источник калибровки оси.");
      }
      if (!sourceSha256.trim() || !/^[a-f0-9]{64}$/i.test(sourceSha256.trim())) {
        throw new Error("Необходимо указать корректный 64-символьный SHA-256 источника калибровки.");
      }

      const metadataPayload = {
        schema_version: 1,
        instrument_id: instrumentId.trim(),
        measurement_id: measurementId.trim() || undefined,
        physical_sample_id: physicalSampleId.trim() || undefined,
        family_id: familyId.trim() || undefined,
        session_id: sessionId.trim() || undefined,
        axis: {
          units: "nm" as const,
          medium,
          source: source.trim(),
          source_sha256: sourceSha256.trim().toLowerCase(),
        },
      };

      const formData = new FormData();
      formData.append("file", csvFile);
      formData.append("profile_id", profileId);
      formData.append("metadata", JSON.stringify(metadataPayload));

      return { prediction: await api.createMeasuredPrediction(formData), fingerprint: submittedFingerprint };
    },
    onSuccess: ({ prediction, fingerprint }) => {
      setLastSubmittedFingerprint(fingerprint);
      setSearchParams({ prediction: prediction.prediction_id });
    },
  });

  // Fills the form like a visitor would; the effect below submits it once the fields are in place.
  const exampleMutation = useMutation({
    mutationFn: async () => {
      const file = await loadRealSampleMean();
      return { file, parsed: await validateMeasuredCsv(file) };
    },
    onSuccess: ({ file, parsed }) => {
      csvSequence.current += 1;
      sourceSequence.current += 1;
      if (csvInput.current) csvInput.current.value = "";
      setCsvFile(file);
      setCsvPreview(parsed);
      setCsvError(null);
      setIsCsvParsing(false);
      setIsCalibHashing(false);
      setCalibFileName("");
      setClientErrors({});
      setInstrumentId(realSample.metadata.instrument_id);
      setUnitsConfirmed(true);
      setMedium(exampleAxis.medium);
      setSource(exampleAxis.source);
      setSourceSha256(exampleAxis.sourceSha256);
      setMeasurementId(realSample.metadata.measurement_id);
      setPhysicalSampleId(realSample.metadata.physical_sample_id);
      setFamilyId(realSample.metadata.family_id);
      setSessionId(realSample.metadata.session_id);
      setIsExample(true);
      setExampleReady(true);
    },
  });

  const exportMutation = useMutation({
    mutationFn: ({ id, format }: { id: string; format: "json" | "csv" | "zip" }) => api.exportMeasured(id, format),
  });

  // Client-side validation prior to submit
  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};

    if (!profileId) {
      errors.profileId = "Выберите приборный профиль.";
    } else if (selectedProfile && !selectedProfile.ready) {
      errors.profileId = `Выбранный профиль недоступен: ${selectedProfile.unavailable_reason ?? "не квалифицирован"}.`;
    }

    if (!csvFile) {
      errors.csv = "Загрузите файл спектра в формате CSV.";
    } else if (csvError) {
      errors.csv = csvError;
    } else if (isCsvParsing || !csvPreview) {
      errors.csv = "Дождитесь завершения проверки CSV.";
    }

    if (!instrumentId.trim()) {
      errors.instrumentId = "Укажите идентификатор прибора измерения.";
    } else if (instrumentId.trim().length > 128) {
      errors.instrumentId = "Идентификатор прибора не может превышать 128 символов.";
    }

    if (!unitsConfirmed) {
      errors.units = "Подтвердите, что шкала указана в нанометрах.";
    }

    if (!medium) {
      errors.medium = "Выберите среду измерения: воздух или вакуум.";
    }

    if (!source.trim()) {
      errors.source = "Укажите источник калибровки или описание шкалы длин волн.";
    } else if (source.trim().length > 200) {
      errors.source = "Описание источника калибровки не должно превышать 200 символов.";
    }

    if (!sourceSha256.trim()) {
      errors.sourceSha256 = "Укажите SHA-256 хеш источника калибровки шкалы.";
    } else if (!/^[a-f0-9]{64}$/i.test(sourceSha256.trim())) {
      errors.sourceSha256 = "SHA-256 должен содержать ровно 64 hex-символа (0-9, a-f).";
    }

    if (measurementId.trim().length > 128) {
      errors.measurementId = "Идентификатор измерения не должен превышать 128 символов.";
    }
    if (physicalSampleId.trim().length > 128) {
      errors.physicalSampleId = "Идентификатор образца не должен превышать 128 символов.";
    }
    if (familyId.trim().length > 128) {
      errors.familyId = "Идентификатор семейства не должен превышать 128 символов.";
    }
    if (sessionId.trim().length > 128) {
      errors.sessionId = "Идентификатор сессии не должен превышать 128 символов.";
    }

    setClientErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;
    if (isCalibHashing || isCsvParsing) return;
    exampleMutation.reset();
    analyzeMutation.mutate(currentFingerprint);
  };

  // Reset form and URL to start a fresh measurement analysis
  const handleStartNew = () => {
    setSearchParams({});
    analyzeMutation.reset();
    exampleMutation.reset();
    setLastSubmittedFingerprint("");
    csvSequence.current += 1;
    sourceSequence.current += 1;
    formRef.current?.reset();
    setCsvFile(null);
    setCsvPreview(null);
    setCsvError(null);
    setIsCsvParsing(false);
    setIsCalibHashing(false);
    clearMeasurement();
    setCalibFileName("");
    setClientErrors({});
    exportMutation.reset();
  };

  // Determine active prediction result
  const activePrediction: MeasuredPredictionResponse | undefined =
    predictionQuery.data ?? analyzeMutation.data?.prediction;

  // Stale detection: if user changed inputs after receiving a result
  const currentFingerprint = JSON.stringify([profileId, instrumentId, unitsConfirmed, medium, source, sourceSha256, csvSequence.current, measurementId, physicalSampleId, familyId, sessionId]);
  useEffect(() => {
    if (!exampleReady) return;
    setExampleReady(false);
    analyzeMutation.mutate(currentFingerprint);
  }, [exampleReady, analyzeMutation, currentFingerprint]);
  const isInputsModifiedAfterAnalysis =
    Boolean(lastSubmittedFingerprint) &&
    lastSubmittedFingerprint !== currentFingerprint &&
    Boolean(activePrediction);

  // Convert CSV preview to synthetic Spectrum object for Chart component
  const previewSpectrum = useMemo<Spectrum | null>(() => {
    if (!csvPreview || !medium) return null;
    return {
      spectrum_id: "preview_local",
      wavelength_nm: csvPreview.wavelength_nm,
      intensity: csvPreview.intensity,
      parameters: {},
      reference_source: source || "measured_preview",
      origin: "uploaded",
      schema_version: 1,
      created_at: new Date().toISOString(),
      measurement_metadata: {},
      units: "nm",
      wavelength_medium: medium || "vacuum",
    };
  }, [csvPreview, source, medium]);

  const busy = analyzeMutation.isPending || exampleMutation.isPending;
  const exampleButton = (
    <button type="button" className={activePrediction ? undefined : "primary"} onClick={() => exampleMutation.mutate()}
      disabled={busy || !selectedProfile?.ready || selectedProfile.instrument_id !== realSample.metadata.instrument_id}>
      <Icon name="spectrum" size={17} />Реальный образец
    </button>
  );
  const isRealSampleResult = activePrediction?.input_axis?.source_sha256 === realSample.inputSha256;

  return (
    <>
      <header className="page-title">
        <div><h1>Измерения</h1><p>Загрузите CSV из двух колонок, длина волны и интенсивность, и укажите прибор и шкалу. Профиль есть только для стенда ChemCam LANL: спектры других приборов он не примет. Файл ChemCam со многими выстрелами удобнее открыть в <Link to="/series">«Сериях выстрелов»</Link>.</p></div>
        <div className="measured-page-actions">
          {activePrediction && <button type="button" onClick={handleStartNew} disabled={busy} id="new-analysis-button"><Icon name="plus" size={17} />Новый анализ</button>}
          {activePrediction && exampleButton}
          <Link className="button" to="/analysis">Анализ обычного CSV<Icon name="arrowRight" size={17} /></Link>
        </div>
      </header>
      <div className="notice warning measured-scope" role="note"><Icon name="info" /><div><strong>Исследовательский режим</strong><p>Профиль проверяли только на тех же данных, на которых разрабатывали. Независимой проверки на образцах без железа и магния ещё не было, поэтому результат не подтверждает состав образца.</p></div></div>
      <div className="workspace measured-workspace">
        <aside className="panel measured-controls" aria-label="Параметры анализа измерения">
          <div className="panel-heading"><h2>Параметры измерения</h2><Icon name="sliders" /></div>
          <form ref={formRef} onSubmit={handleSubmit} noValidate>
            <fieldset className="measured-fieldset" disabled={busy}>
              <section className="measured-form-section">
                <h3>Спектр и прибор</h3>
                <div className="field-group"><label htmlFor={profileSelectId}>Приборный профиль <span aria-hidden="true">*</span></label>
                  {profilesQuery.isLoading && <Loading>Загрузка профилей…</Loading>}
                  {profilesQuery.error && <ErrorNotice error={profilesQuery.error} id="profiles-error" />}
                  {profilesQuery.data && <select id={profileSelectId} value={profileId} onChange={(event) => { setProfileId(event.target.value); clearError("profileId"); }} aria-invalid={Boolean(clientErrors.profileId)} aria-describedby={clientErrors.profileId ? "profile-error" : undefined}>
                    <option value="">Выберите профиль</option>{profilesQuery.data.map((profile) => <option key={profile.profile_id} value={profile.profile_id}>{profile.profile_id} ({profile.ready ? "готов" : "недоступен"})</option>)}
                  </select>}
                  {clientErrors.profileId && <span className="field-error-text" id="profile-error" role="alert">{clientErrors.profileId}</span>}
                  {profilesQuery.data?.length === 0 && <p className="field-helper">Приборных профилей нет. Установите профиль на сервере и обновите страницу.</p>}
                </div>
                {selectedProfile && <details className="measured-profile" aria-label="Сведения о приборном профиле"><summary>Требования профиля<span className={`badge ${selectedProfile.ready ? "badge-success" : "badge-danger"}`}>{selectedProfile.ready ? "Профиль готов" : "Недоступен"}</span></summary>
                  {selectedProfile.unavailable_reason && <p className="field-error-text">Причина: {selectedProfile.unavailable_reason}</p>}
                  <dl className="status-facts"><div><dt>Ожидаемый прибор:</dt><dd><code>{selectedProfile.instrument_id}</code></dd></div><div><dt>Диапазоны</dt><dd>{selectedProfile.coverage_requirements.bands_nm.map((band) => `${band[0]}–${band[1]}`).join(", ")} нм</dd></div><div><dt>Максимальный разрыв</dt><dd>{selectedProfile.coverage_requirements.max_gap_nm} нм</dd></div><div><dt>Базовая шкала</dt><dd>{mediumName(selectedProfile.scale_requirements.medium)}</dd></div></dl>
                  <p className="field-helper">Допустим пересчёт из {selectedProfile.scale_requirements.conversion_supported.map(mediumName).join(", ") || "—"}.</p>
                  <p className="field-helper">Определяет элементы:</p><div className="meta-chips">{selectedProfile.supported_elements.map((element) => <span key={element} className="badge badge-info">{element}</span>)}</div>
                  <p className="field-helper">Не определяет:</p><div className="meta-chips">{selectedProfile.unknown_elements.map((element) => <span key={element} className="badge badge-neutral">{element}</span>)}</div>
                  <details className="profile-technical"><summary>Идентификаторы профиля</summary><p className="field-helper">Назначение: {selectedProfile.scope}<br />Квалификация: {selectedProfile.qualification}<br />SHA-256: <code>{selectedProfile.sha256}</code></p></details>
                </details>}
                <div className="field-group"><label htmlFor={csvInputId}>Файл спектра (CSV) <span aria-hidden="true">*</span></label><input ref={csvInput} id={csvInputId} type="file" accept=".csv" onChange={handleCsvChange} aria-invalid={Boolean(clientErrors.csv || csvError)} aria-describedby={clientErrors.csv || csvError ? "csv-error" : "csv-help"} />
                  <span className="field-helper" id="csv-help">Заголовок <code>wavelength_nm,intensity</code>. От 2 до 100 000 точек, до 16 МБ (16 000 000 байт).</span>
                  {isCsvParsing && <small className="muted" role="status">Проверка CSV…</small>}
                  {(clientErrors.csv || csvError) && <span className="field-error-text" id="csv-error" role="alert">{clientErrors.csv || csvError}</span>}
                  {isExample && <span className="badge badge-info">Реальный образец {realSample.name}, среднее по выстрелам</span>}
                  {csvPreview && <small className="status-success" role="status"><Icon name="check" size={15} /> Загружено {csvPreview.pointCount.toLocaleString("ru")} точек · {csvPreview.minWavelength.toFixed(1)}–{csvPreview.maxWavelength.toFixed(1)} нм</small>}
                </div>
                <div className="field-group"><label htmlFor={instrumentInputId}>Идентификатор прибора измерения <span aria-hidden="true">*</span></label><input id={instrumentInputId} type="text" maxLength={128} value={instrumentId} placeholder="например: chemcam-lanl-testbed" onChange={(event) => { setInstrumentId(event.target.value); clearError("instrumentId"); }} aria-invalid={Boolean(clientErrors.instrumentId)} aria-describedby={clientErrors.instrumentId ? "inst-error" : "inst-help"} /><span className="field-helper" id="inst-help">Прибор должен соответствовать паспорту профиля. До 128 символов.</span>
                  {selectedProfile && <button type="button" className="measured-helper-button" onClick={() => { setInstrumentId(selectedProfile.instrument_id); clearError("instrumentId"); }}>Подставить прибор профиля: {selectedProfile.instrument_id}</button>}
                  {clientErrors.instrumentId && <span className="field-error-text" id="inst-error" role="alert">{clientErrors.instrumentId}</span>}
                </div>
              </section>
              <section className="measured-form-section">
                <h3>Шкала длин волн</h3>
                <div className="field-group"><label className="check" htmlFor={unitsCheckId}><input id={unitsCheckId} type="checkbox" checked={unitsConfirmed} onChange={(event) => { setUnitsConfirmed(event.target.checked); clearError("units"); }} aria-invalid={Boolean(clientErrors.units)} aria-describedby={clientErrors.units ? "units-error" : "units-help"} /><span>Подтверждаю, что длина волны в CSV представлена в <strong>нм</strong> <span aria-hidden="true">*</span></span></label><span className="field-helper" id="units-help">Подтверждение относится к исходному файлу.</span>{clientErrors.units && <span className="field-error-text" id="units-error" role="alert">{clientErrors.units}</span>}</div>
                <div className="field-group"><label htmlFor={mediumSelectId}>Среда измерения шкалы <span aria-hidden="true">*</span></label><select id={mediumSelectId} value={medium} onChange={(event) => { setMedium(event.target.value as "air" | "vacuum" | ""); clearError("medium"); }} aria-invalid={Boolean(clientErrors.medium)} aria-describedby={clientErrors.medium ? "medium-error" : "medium-help"}><option value="">Выберите шкалу</option><option value="air">Воздух</option><option value="vacuum">Вакуум</option></select><span className="field-helper" id="medium-help">Шкалу для воздуха сервер пересчитает в вакуум по Peck–Reeder (1972).</span>{clientErrors.medium && <span className="field-error-text" id="medium-error" role="alert">{clientErrors.medium}</span>}</div>
                <div className="field-group"><label htmlFor={sourceInputId}>Источник калибровки шкалы <span aria-hidden="true">*</span></label><input id={sourceInputId} type="text" maxLength={200} value={source} placeholder="например: ChemCam Testbed Calibration Protocol v2" onChange={(event) => { setSource(event.target.value); clearError("source"); }} aria-invalid={Boolean(clientErrors.source)} aria-describedby={clientErrors.source ? "source-error" : "source-help"} /><span className="field-helper" id="source-help">Название документа или протокола калибровки шкалы. До 200 символов.</span>{clientErrors.source && <span className="field-error-text" id="source-error" role="alert">{clientErrors.source}</span>}</div>
                <div className="field-group"><label htmlFor={sourceShaInputId}>SHA-256 источника шкалы <span aria-hidden="true">*</span></label><input id={sourceShaInputId} type="text" maxLength={64} value={sourceSha256} placeholder="64 символа SHA-256 документа калибровки" onChange={(event) => { sourceSequence.current += 1; setIsCalibHashing(false); setSourceSha256(event.target.value); clearError("sourceSha256"); }} aria-invalid={Boolean(clientErrors.sourceSha256)} aria-describedby={clientErrors.sourceSha256 ? "sha-error" : "sha-help"} /><span className="field-helper" id="sha-help">Хеш документа или файла, из которого взята шкала. Хеш загруженного CSV или модели не подходит.</span>
                  <label className="calibration-file-label" htmlFor={calibFileInputId}>Рассчитать SHA-256 локального файла калибровки</label><input id={calibFileInputId} type="file" onChange={handleCalibFileChange} aria-describedby="calibration-file-help" /><small className="muted" id="calibration-file-help">{isCalibHashing ? "Вычисление SHA-256…" : calibFileName ? `Рассчитано для файла: ${calibFileName}` : "Файл остаётся на вашем компьютере."}</small>
                  {clientErrors.sourceSha256 && <span className="field-error-text" id="sha-error" role="alert">{clientErrors.sourceSha256}</span>}
                </div>
              </section>
              <details className="measured-optional"><summary>Образец и сессия</summary>
                <div className="field-group"><label htmlFor={measIdInputId}>Идентификатор измерения</label><input id={measIdInputId} type="text" maxLength={128} value={measurementId} placeholder="meas-..." onChange={(event) => setMeasurementId(event.target.value)} /><span className="field-helper">До 128 символов. Если не указан, сформируется автоматически.</span></div>
                <div className="field-group"><label htmlFor={sampleIdInputId}>Идентификатор образца</label><input id={sampleIdInputId} type="text" maxLength={128} value={physicalSampleId} placeholder="sample-..." onChange={(event) => setPhysicalSampleId(event.target.value)} /></div>
                <div className="field-group"><label htmlFor={familyIdInputId}>Семейство образцов</label><input id={familyIdInputId} type="text" maxLength={128} value={familyId} placeholder="family-..." onChange={(event) => setFamilyId(event.target.value)} /></div>
                <div className="field-group"><label htmlFor={sessionIdInputId}>Идентификатор сессии</label><input id={sessionIdInputId} type="text" maxLength={128} value={sessionId} placeholder="session-..." onChange={(event) => setSessionId(event.target.value)} /></div>
              </details>
              {analyzeMutation.error && <ErrorNotice error={analyzeMutation.error} id="mutation-error" />}
              <button className="primary full measured-submit" type="submit" disabled={analyzeMutation.isPending || isCsvParsing || isCalibHashing} id="submit-measured-analysis"><Icon name="play" size={17} />{analyzeMutation.isPending ? "Выполняется анализ…" : "Выполнить анализ измерения"}</button>
            </fieldset>
          </form>
        </aside>
        <section className="panel measured-results" aria-label="Результаты анализа" aria-busy={analyzeMutation.isPending}>
          {isInputsModifiedAfterAnalysis && <div className="notice warning" role="status"><Icon name="info" /><div><strong>Входные данные изменены:</strong><p>Ниже сохранён предыдущий расчёт. Запустите анализ повторно, чтобы применить параметры формы.</p></div></div>}
          {exampleMutation.error && <ErrorNotice error={exampleMutation.error} />}
          {busy && <Loading>Сервер выполняет приборный анализ спектра и проверку покрытия…</Loading>}
          {predictionQuery.error && <ErrorNotice error={predictionQuery.error} id="prediction-query-error" />}
          {predictionQuery.isLoading && <Loading>Загрузка сохранённого результата измерения…</Loading>}
          {activePrediction ? <div className="result" id="prediction-result-view">
            <div className="panel-heading measured-result-heading"><div><h2>Результат измерения</h2><small className="muted measured-record-id">ID: {activePrediction.prediction_id}</small><small className="muted">{new Date(activePrediction.created_at).toLocaleString("ru")} · {activePrediction.instrument_id}</small></div>
              <div className="export-actions">{(["json", "csv", "zip"] as const).map((format) => <button key={format} type="button" disabled={exportMutation.isPending} onClick={() => exportMutation.mutate({ id: activePrediction.prediction_id, format })}><Icon name="download" size={15} />Экспорт {format.toUpperCase()}</button>)}</div>
            </div>
            {exportMutation.error && <ErrorNotice error={exportMutation.error} />}
            <dl className="measured-summary"><div><dt>Приборный профиль</dt><dd>{activePrediction.profile_id}</dd></div><div><dt>Обнаружены</dt><dd className="status-success">{activePrediction.detected_elements.length ? activePrediction.detected_elements.join(", ") : "Не обнаружены"}</dd></div><div><dt>Преобразование оси</dt><dd>{activePrediction.wavelength_conversion ? `${mediumName(String(activePrediction.wavelength_conversion.from))} → ${mediumName(String(activePrediction.wavelength_conversion.to))}` : "Без пересчёта (вакуум)"}</dd></div><div><dt>Режим</dt><dd>{activePrediction.calibrated ? "Калиброванный отклик" : "Исследовательский"}</dd></div></dl>
            {isRealSampleResult && <div className="notice" role="note" data-testid="measured-sample-note"><Icon name="info" /><div><strong>Реальное измерение стандарта {realSample.name}</strong><p>Стенд ChemCam, 28 июня 2019 года, архив NASA PDS. Профиль обучали в том числе на этом измерении, поэтому найденные элементы ничего не говорят о его точности. Содержание оксидов и паспорт этого образца есть в <Link to="/series">«Сериях выстрелов»</Link>.</p></div></div>}
            <section className="measured-element-section"><h3>Оценки присутствия элементов</h3><p className="muted">Оценка модели — не вероятность. «Не определено» означает отказ от классификации, а не отсутствие элемента.</p>
              <MeasuredElementTable predictions={activePrediction.predictions} />
            </section>
            {previewSpectrum && lastSubmittedFingerprint && !isInputsModifiedAfterAnalysis ? <section className="measured-chart-section"><h3>Спектральный график загруженного измерения</h3><SpectrumChart spectrum={previewSpectrum} units="nm" medium={medium || "vacuum"} /></section> : <div className="notice" role="note"><Icon name="file" /><div><strong>Исходный спектр</strong><p>Точки сохранённого расчёта доступны в <code>input.csv</code> ZIP-экспорта. График текущего черновика не подменяет сохранённый результат.</p></div></div>}
            <details className="measured-provenance"><summary>Происхождение данных и контрольные суммы</summary><dl className="status-facts"><div><dt>Хеш входного CSV (SHA-256)</dt><dd><code>{String(activePrediction.input_provenance?.input_sha256 ?? "—")}</code></dd></div><div><dt>Число точек спектра</dt><dd>{String(activePrediction.input_provenance?.input_points ?? "—")}</dd></div><div><dt>Хеш метаданных (SHA-256)</dt><dd><code>{String(activePrediction.input_provenance?.metadata_sha256 ?? "—")}</code></dd></div><div><dt>Источник калибровки шкалы</dt><dd>{String(activePrediction.input_axis?.source ?? "—")}</dd></div><div><dt>Хеш источника калибровки</dt><dd><code>{String(activePrediction.input_axis?.source_sha256 ?? "—")}</code></dd></div></dl></details>
            <details><summary>Полный технический протокол ответа (JSON)</summary><pre>{JSON.stringify(activePrediction, null, 2)}</pre></details>
          </div> : previewSpectrum ? <div><div className="panel-heading"><div><h2>Загруженный спектр</h2><small className="muted measured-record-id">{csvFile?.name}</small><small className="muted">Точек: {csvPreview?.pointCount.toLocaleString("ru")} · {csvPreview?.minWavelength.toFixed(2)}–{csvPreview?.maxWavelength.toFixed(2)} нм · {mediumName(medium)}</small></div><span className="badge badge-info">Предпросмотр</span></div><SpectrumChart spectrum={previewSpectrum} units="nm" medium={medium || "vacuum"} /><p className="muted">Формат проверен. Подтвердите калибровку оси и прибор, чтобы выполнить анализ. Предпросмотр показывает исходную шкалу файла.</p></div> : <div className="measured-empty"><div className="empty-icon"><EmissionGlyph /></div><h2>{csvPreview ? "Подтвердите шкалу спектра" : "Измерение не выбрано"}</h2><p>{csvPreview ? "Укажите в параметрах, для воздуха она или для вакуума. После подтверждения шкалы появится график исходного файла." : "Загрузите двухколоночный CSV и укажите происхождение шкалы. Здесь появятся спектр, оценки элементов и диагностика покрытия."}</p>{!csvPreview && <div className="actions">{exampleButton}</div>}<ol className="measured-steps"><li><Icon name="upload" /><div><strong>Загрузите спектр</strong><small>До 100 000 точек и 16 МБ</small></div></li><li><Icon name="sliders" /><div><strong>Подтвердите прибор и шкалу</strong><small>Нанометры, воздух или вакуум, источник калибровки</small></div></li><li><Icon name="spectrum" /><div><strong>Изучите результат</strong><small>Отклик, пороги и причины отказа по каждому элементу</small></div></li></ol></div>}
        </section>
      </div>
    </>
  );
}
