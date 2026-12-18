import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError, type GenerateInput, type SpectrumSummary } from "../api/client";
import { ErrorNotice, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { ComparePlot } from "./ComparePlot";
import "./Compare.css";

type Side = "A" | "B";

function demoInput(side: Side): GenerateInput {
  return {
    elements: ["Fe", "H", "Na"], component_weights: [1, 0.8, 0.5], seed: 42, ion_stage: 1,
    sampling_step_nm: 0.05, instrumental_fwhm_nm: 0.5, profile: "gaussian", lorentzian_fwhm_nm: 0,
    noise_model: "gaussian", snr_db: null, photon_scale: 1000, read_noise_std: 0, response_slope: 0,
    background_level: 0, background_slope: 0, amplitude_variation: 0,
    calibration_shift_nm: side === "B" ? 0.4 : 0,
    measurement_metadata: { sample_id: `Fe · H · Na / ${side === "A" ? "0 нм" : "+0,4 нм"}` },
  };
}

async function ensureDemoSpectrum(client: QueryClient, side: Side) {
  const key = ["comparison-demo-spectrum", side];
  return client.fetchQuery({
    queryKey: key,
    staleTime: 0, gcTime: Infinity, retry: false,
    queryFn: async () => {
      const existing = client.getQueryData<string>(key);
      if (existing) {
        try {
          await api.spectrum(existing);
          return existing;
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 404)) throw error;
        }
      }
      const spectrum = await api.generate(demoInput(side));
      client.setQueryData(["spectrum", spectrum.spectrum_id], spectrum);
      void client.invalidateQueries({ queryKey: ["spectra"] });
      return spectrum.spectrum_id;
    },
  });
}

function DemoPair({ compact, onSelect }: { compact: boolean; onSelect: (a: string, b: string) => void }) {
  const client = useQueryClient();
  const demo = useMutation({
    mutationFn: async () => {
      const a = await ensureDemoSpectrum(client, "A");
      const b = await ensureDemoSpectrum(client, "B");
      return { a, b };
    },
  });
  const button = (
    <button type="button" className={compact ? "comparison-demo-trigger" : "primary"} disabled={demo.isPending}
      onClick={() => demo.mutate(undefined, { onSuccess: ({ a, b }) => onSelect(a, b) })}>
      <Icon name="flask" size={17} />{demo.isPending ? "Подготовка пары…" : "Открыть пример со сдвигом"}
    </button>
  );
  if (compact) return <div>{button}<ErrorNotice error={demo.error} /></div>;
  return (
    <section className="panel comparison-demo">
      <div>
        <span className="comparison-origin"><Icon name="flask" size={16} />Синтетический пример</span>
        <h2>Одна смесь, две шкалы длин волн</h2>
        <p>У двух спектров Fe, H и Na одинаковые веса компонентов. Во втором спектре линии сдвинуты на 0,4 нм.</p>
        {button}
        <ErrorNotice error={demo.error} />
      </div>
      <dl className="comparison-demo-values">
        <div><dt><span className="comparison-key compare-a">A</span>Исходная шкала</dt><dd>0 <small>нм</small></dd></div>
        <div><dt><span className="comparison-key compare-b">B</span>Сдвиг линий</dt><dd>+0,4 <small>нм</small></dd></div>
      </dl>
    </section>
  );
}

function itemTitle(item: SpectrumSummary) {
  const displayName = item.computed?.display_name;
  return item.measurement_metadata?.sample_id?.trim()
    || (typeof displayName === "string" && displayName.trim())
    || (item.origin === "uploaded" ? "Загруженный CSV" : "Синтетический спектр");
}

function SpectrumPicker({ side, id, listed, responseLabel, responseOrigin, onChange }: {
  side: Side; id: string; listed: SpectrumSummary[]; responseLabel?: string;
  responseOrigin?: string; onChange: (id: string) => void;
}) {
  const title = `Спектр ${side}`;
  const selected = listed.find(record => record.spectrum_id === id);
  const label = selected ? itemTitle(selected) : responseLabel || id.slice(0, 12);
  const origin = selected?.origin ?? responseOrigin;
  return (
    <div className={`comparison-picker compare-${side.toLowerCase()}`}>
      <label htmlFor={`compare-pick-${side}`}><span className="comparison-key" aria-hidden="true">{side}</span>{title}</label>
      <select id={`compare-pick-${side}`} value={id} onChange={event => onChange(event.target.value)}>
        <option value="">Выберите спектр</option>
        {id && !selected && <option value={id}>{label} · {id.slice(0, 8)}</option>}
        {listed.map(item => <option key={item.spectrum_id} value={item.spectrum_id}>
          {itemTitle(item)} · {new Date(item.created_at).toLocaleDateString("ru")} · {item.spectrum_id.slice(0, 8)}
        </option>)}
      </select>
      {id && <div className="comparison-picked">
        <span>{origin === "generated" ? "Синтетический образец" : origin === "uploaded" ? "Загруженный CSV" : id.slice(0, 12)}</span>
        <Link to={`/analysis?spectrum=${encodeURIComponent(id)}`} aria-label={`Анализ спектра ${side}`}>
          Открыть анализ <Icon name="arrowUpRight" size={13} />
        </Link>
      </div>}
    </div>
  );
}

export function Compare() {
  const [params, setParams] = useSearchParams();
  const a = params.get("a") ?? "";
  const b = params.get("b") ?? "";
  const both = Boolean(a && b);
  const history = useInfiniteQuery({
    queryKey: ["spectra"], queryFn: ({ pageParam, signal }) => api.spectra(pageParam, { signal }),
    initialPageParam: undefined as string | undefined, getNextPageParam: page => page.next_cursor ?? undefined,
  });
  const comparison = useQuery({
    queryKey: ["compare-spectra", a, b], queryFn: ({ signal }) => api.compareSpectra(a, b, { signal }),
    enabled: both, retry: false, staleTime: 60_000,
  });
  const records = new Map<string, SpectrumSummary>();
  history.data?.pages.forEach(page => page.items.forEach(item => records.set(item.spectrum_id, item)));
  const listed = [...records.values()];
  function select(left: string, right: string) {
    const next = new URLSearchParams();
    if (left) next.set("a", left);
    if (right) next.set("b", right);
    setParams(next, { preventScrollReset: true });
  }
  const compact = Boolean(a || b);
  const demo = <DemoPair key={JSON.stringify([a, b])} compact={compact} onSelect={select} />;
  return (
    <div className="comparison-page">
      <header className="page-title">
        <div><h1>Сравнение спектров</h1><p>Наложите два спектра друг на друга и посмотрите, в чём они расходятся.</p></div>
        {compact && demo}
      </header>
      {!compact && demo}
      <section className="panel comparison-input" aria-label="Выбор пары спектров">
        <div className="comparison-tools">
          <h2>Пара из истории</h2>
          {history.hasNextPage && <button type="button" disabled={history.isFetchingNextPage}
            onClick={() => void history.fetchNextPage()}>Ещё спектры</button>}
        </div>
        <div className="comparison-pickers">
          <SpectrumPicker side="A" id={a} listed={listed} responseLabel={comparison.data?.left_label}
            responseOrigin={comparison.data?.left_origin} onChange={id => select(id, b)} />
          <button type="button" className="comparison-swap" disabled={!both || a === b}
            aria-label="Поменять спектры местами" title="Поменять спектры местами" onClick={() => select(b, a)}>
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor"
              strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 8h17l-4-4M21 16H4l4 4" />
            </svg>
          </button>
          <SpectrumPicker side="B" id={b} listed={listed} responseLabel={comparison.data?.right_label}
            responseOrigin={comparison.data?.right_origin} onChange={id => select(a, id)} />
        </div>
        {compact && !both && <p className="comparison-empty">
          Для наложения выберите спектр {a ? "B" : "A"}.
        </p>}
        {history.isLoading && <Loading>Загружаем историю спектров…</Loading>}
        <ErrorNotice error={history.error} />
        {history.isError && <button type="button" onClick={() => void history.refetch()}>Повторить загрузку истории</button>}
        {history.isSuccess && !listed.length && (
          <p className="comparison-empty">История пуста. Откройте пример со сдвигом или <Link to="/analysis">загрузите свой CSV</Link>.</p>
        )}
      </section>
      {both && comparison.isLoading && <Loading>Сопоставляем участки спектров…</Loading>}
      {comparison.isError && <div className="panel">
        <ErrorNotice error={comparison.error} />
        <button type="button" onClick={() => void comparison.refetch()}>Повторить сравнение</button>
      </div>}
      {both && comparison.data && !comparison.isError && (
        <ComparePlot key={JSON.stringify([a, b])} result={comparison.data} />
      )}
    </div>
  );
}
