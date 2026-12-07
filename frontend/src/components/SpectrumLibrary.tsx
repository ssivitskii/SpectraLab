import { useId, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, type SpectrumSummary } from "../api/client";
import { ErrorNotice, Loading } from "./Feedback";
import { Icon } from "./Icon";
import { spikeCeiling } from "./plotData";
import { spectralStops } from "../lib/spectralColor";
import "./SpectrumLibrary.css";

type Envelope = ([number, number] | null)[];

const date = new Intl.DateTimeFormat("ru", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const wavelength = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
const pageStep = 3;

function isEnvelope(value: unknown): value is Envelope {
  return Array.isArray(value) && value.length > 0 && value.length <= 64 && value.every(pair =>
    pair === null || (Array.isArray(pair) && pair.length === 2 &&
      typeof pair[0] === "number" && Number.isFinite(pair[0]) &&
      typeof pair[1] === "number" && Number.isFinite(pair[1]) && pair[0] <= pair[1])
  );
}

function SignalPreview({ envelope, startNm, endNm }: { envelope: unknown; startNm?: unknown; endNm?: unknown }) {
  const gradientId = useId().replace(/:/g, "");
  if (!isEnvelope(envelope)) return <div className="library-no-preview">Превью недоступно</div>;

  const samples = envelope.flatMap(pair => pair ?? []);
  if (!samples.length) return <div className="library-no-preview">Нет отсчётов</div>;
  const min = Math.min(...samples);
  // Scale to the signal, not to a lone artifact pixel; taller bins are clipped at the top.
  const max = spikeCeiling(envelope.map(pair => pair?.[1] ?? Number.NaN)) ?? Math.max(...samples);
  const magnitude = Math.max(Math.abs(min), Math.abs(max));
  function y(value: number) {
    if (max === min) return 25;
    return 46 - 42 * ((Math.min(value, max) / magnitude - min / magnitude) / (max / magnitude - min / magnitude));
  }
  const path = envelope.flatMap((pair, i) => {
    if (!pair) return [];
    const x = ((i + 0.5) * 256 / envelope.length).toFixed(2);
    return [`M${x},${y(pair[0]).toFixed(2)}V${y(pair[1]).toFixed(2)}`];
  }).join(" ");
  return (
    <svg className="library-preview" viewBox="0 0 256 50" preserveAspectRatio="none" role="img"
      aria-label="Минимумы и максимумы измеренного сигнала по интервалам длины волны">
      {typeof startNm === "number" && typeof endNm === "number" && endNm > startNm && <defs>
        {/* Each interval is tinted with the perceived colour of its wavelength. */}
        <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="0" x2="256" y1="0" y2="0">
          {spectralStops(startNm, endNm, 18).map(stop => <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />)}
        </linearGradient>
      </defs>}
      <path d={path} fill="none" stroke={typeof startNm === "number" && typeof endNm === "number" && endNm > startNm ? `url(#${gradientId})` : "currentColor"}
        strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function SpectrumCard({ item, activeId }: { item: SpectrumSummary; activeId?: string }) {
  const metrics = item.computed;
  const name = item.measurement_metadata?.sample_id ||
    (typeof metrics.display_name === "string" && metrics.display_name) || `Спектр ${item.spectrum_id.slice(0, 8)}`;
  const start = metrics.wavelength_min_nm, end = metrics.wavelength_max_nm;
  const created = new Date(item.created_at);
  const active = activeId === item.spectrum_id;
  return (
    <li className="library-item" data-active={active}>
      <div className="library-origin">
        <Icon name={item.origin === "generated" ? "flask" : "file"} size={15} />
        {item.origin === "generated" ? "Синтетический спектр" : "Загруженный CSV"}
      </div>
      <h3 title={name}>{name}</h3>
      <SignalPreview envelope={metrics.preview_envelope} startNm={start} endNm={end} />
      <div className="library-numbers">
        {typeof start === "number" && typeof end === "number" && (
          <span>{wavelength.format(start)}–{wavelength.format(end)} нм</span>
        )}
        {typeof metrics.point_count === "number" && <span>Отсчёты · {metrics.point_count.toLocaleString("ru")}</span>}
      </div>
      <div className="library-identity">
        {Number.isFinite(created.getTime()) && <time dateTime={item.created_at}>{date.format(created)}</time>}
        <code title={item.spectrum_id}>{item.spectrum_id.slice(0, 8)}</code>
      </div>
      <div className="library-actions">
        {active ? <span className="library-current"><Icon name="check" size={15} />Открыт</span> : <>
          <Link to={`/analysis?spectrum=${item.spectrum_id}`} aria-label={`Открыть спектр ${name}`}>
            Открыть <Icon name="arrowRight" size={15} />
          </Link>
          {activeId && <Link to={`/compare?a=${activeId}&b=${item.spectrum_id}`}
            aria-label={`Сравнить текущий спектр с ${name}`}>Сравнить</Link>}
        </>}
      </div>
    </li>
  );
}

export function SpectrumLibrary({ activeId }: { activeId?: string }) {
  const [visibleCount, setVisibleCount] = useState(pageStep);
  const history = useInfiniteQuery({
    queryKey: ["spectra"],
    queryFn: ({ pageParam, signal }) => api.spectra(pageParam, { signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: last => last.next_cursor ?? undefined,
  });
  const items = history.data?.pages.flatMap(page => page.items) ?? [];
  async function showMore() {
    if (visibleCount >= items.length && history.hasNextPage) {
      const next = await history.fetchNextPage();
      if (next.isFetchNextPageError) return;
    }
    setVisibleCount(count => count + pageStep);
  }
  return (
    <section className="panel spectrum-library" aria-label="Последние спектры">
      <header><Icon name="folder" /><h2>Последние спектры</h2></header>
      {history.isPending && <Loading>Загружаем каталог…</Loading>}
      {history.error && <ErrorNotice error={history.error} />}
      {history.isError && !items.length && (
        <button type="button" onClick={() => void history.refetch()}>Повторить загрузку каталога</button>
      )}
      {history.isSuccess && !items.length && <p className="library-empty">
        Здесь появятся спектры из генератора и загруженные файлы CSV.
      </p>}
      {items.length > 0 && <ul className="library-grid">
        {items.slice(0, visibleCount).map(item => (
          <SpectrumCard key={item.spectrum_id} item={item} activeId={activeId} />
        ))}
      </ul>}
      {(visibleCount < items.length || history.hasNextPage) && (
        <button type="button" className="library-more" disabled={history.isFetchingNextPage}
          onClick={() => void showMore()}>{history.isFetchingNextPage ? "Загрузка…" : "Показать ещё спектры"}</button>
      )}
    </section>
  );
}
