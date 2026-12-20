import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { ErrorNotice, Loading } from "./Feedback";
import { Icon } from "./Icon";
import { MeasuredElementTable } from "./MeasuredElementTable";

const PROFILE_ID = "calcium-v4";

/**
 * Element recognition with the ChemCam instrument profile for one stored shot series.
 * The server applies the profile to the series' original CCS file with the aggregation
 * the profile was trained on, not to the QC median drawn on this page.
 */
export function SeriesProfileCard({ seriesId, recordedInstrument }: { seriesId: string; recordedInstrument?: string }) {
  const confirmId = useId();
  const [answer, setConfirmed] = useState<boolean>();
  const profileQuery = useQuery({
    queryKey: ["instrumentProfile", PROFILE_ID],
    queryFn: ({ signal }) => api.instrumentProfile(PROFILE_ID, { signal }),
  });
  const run = useMutation({
    mutationFn: (instrument_id: string) =>
      api.seriesMeasuredProfile(seriesId, { profile_id: PROFILE_ID, instrument_id }),
  });

  const profile = profileQuery.data;
  const instrument = profile?.instrument_id ?? "";
  // A series already recorded for this instrument needs no second confirmation.
  const confirmed = answer ?? (Boolean(instrument) && recordedInstrument === instrument);
  const otherInstrument =
    recordedInstrument && !recordedInstrument.startsWith("unspecified-") && recordedInstrument !== instrument
      ? recordedInstrument
      : null;
  const result = run.data;

  return (
    <section className="panel series-profile" aria-labelledby={`${confirmId}-title`}>
      <div className="panel-heading">
        <div className="module-title">
          <h2 id={`${confirmId}-title`}>Элементы по профилю ChemCam</h2>
          <span className="badge badge-warning">независимо не проверен</span>
        </div>
        <Icon name="spectrum" />
      </div>
      {profileQuery.isLoading && <Loading>Загрузка приборного профиля…</Loading>}
      {profileQuery.error && <ErrorNotice error={profileQuery.error} />}
      {profile && (
        <>
          <p className="muted">
            Профиль <code>{profile.profile_id}</code> оценивает {profile.supported_elements.join(", ")} и обучен на
            спектрах стенда <code>{instrument}</code>. Он применяется к среднему выстрелов{" "}
            {"6…N"} исходного файла, как при обучении, а не к медиане годных выстрелов на графике выше. Его
            проверяли только на тех же данных, на которых разрабатывали: независимой проверки не было.
          </p>
          {otherInstrument ? (
            <div className="notice warning" role="note">
              <Icon name="info" />
              <div>
                <strong>Профиль не подходит для этой серии</strong>
                <p>
                  Серия записана для прибора <code>{otherInstrument}</code>, а профиль обучен только на{" "}
                  <code>{instrument}</code>.
                </p>
              </div>
            </div>
          ) : result ? null : (
            <div className="series-profile-run">
              <label className="check" htmlFor={confirmId}>
                <input
                  id={confirmId}
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                <span>Серия снята на стенде ChemCam LANL (<code>{instrument}</code>)</span>
              </label>
              <button
                type="button"
                className="primary"
                disabled={!confirmed || run.isPending}
                onClick={() => run.mutate(instrument)}
              >
                <Icon name="play" size={17} />
                {run.isPending ? "Распознавание…" : "Распознать элементы"}
              </button>
            </div>
          )}
          {run.error && <ErrorNotice error={run.error} />}
          {result && (
            <div className="stack">
              <dl className="measured-summary">
                <div>
                  <dt>Обнаружены</dt>
                  <dd className="status-success">
                    {result.detected_elements.length ? result.detected_elements.join(", ") : "Не обнаружены"}
                  </dd>
                </div>
                <div>
                  <dt>Прибор</dt>
                  <dd>{result.instrument_id}</dd>
                </div>
              </dl>
              <p className="muted">
                Оценка модели — не вероятность. «Не определено» означает отказ от классификации, а не
                отсутствие элемента.
              </p>
              <MeasuredElementTable predictions={result.predictions} />
              <Link className="button" to={`/measured?prediction=${result.prediction_id}`}>
                Полный результат и экспорт
                <Icon name="arrowRight" size={17} />
              </Link>
            </div>
          )}
        </>
      )}
    </section>
  );
}
