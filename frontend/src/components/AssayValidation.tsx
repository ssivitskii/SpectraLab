import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Data, Layout } from "plotly.js";
import { checkedOxides, oxideLabels, type CheckedOxide } from "../lib/assayValidation";
import reportUrl from "../../../reports/chemcam_assay_external_v1/summary.json?url";
import { Chart } from "./Chart";
import { chartColors } from "./chartTheme";
import { Loading } from "./Feedback";
import { Icon } from "./Icon";

type Row = {
  target: string;
  oxide: string;
  truth: number;
  v4_value: number | null;
  v4_low: number | null;
  v4_high: number | null;
};
type Answered = Row & { v4_value: number; v4_low: number; v4_high: number };

const order: CheckedOxide[] = ["Al2O3", "MgO", "FeOT", "CaO", "SiO2", "TiO2"];

const notes: Record<CheckedOxide, string> = {
  Al2O3: "Самый надёжный результат: ошибка втрое меньше, чем если всегда называть одно типичное содержание.",
  MgO: "Высокие содержания занижаются: у DV12 оценка 35,2% вместо 49,5%.",
  FeOT: "Высокие содержания занижаются: у GoeDV оценка 39,3% вместо 78,3%. На обычных породах модель не показала преимущества над одним типичным содержанием.",
  CaO: "У DV8 оценка 5,9% вместо 46,9%. На обычных породах модель не показала преимущества над одним типичным содержанием.",
  SiO2: "Модель сильно завышает SiO₂ там, где его почти нет: у PurpDV 48,9% вместо 0,06%. Ошибка выросла в 1,5002 раза, чуть выше порога. Средний интервал шириной 72 п.п. почти не ограничивает ответ.",
  TiO2: "Модель не точнее одного типичного содержания. У IlmDV оценка 1,4% вместо 36,6%.",
};

const criteria = [
  ["availability", "Ответила хотя бы для половины стандартов"],
  ["accuracy_transfers", "Ошибка выросла не больше чем в 1,5 раза"],
  ["better_than_constant", "Точнее одного типичного содержания"],
  ["interval_coverage", "Интервалы накрывают состав примерно с заявленной частотой"],
] as const;

const number = (value: number, digits = 1) =>
  value.toLocaleString("ru", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const percent = (value: number) => value.toLocaleString("ru", { maximumFractionDigits: 3 });
const isAnswered = (row: Row): row is Answered => row.v4_value !== null;

export function AssayValidation() {
  const [oxide, setOxide] = useState<CheckedOxide>("Al2O3");
  const report = useQuery<{ predictions: Row[] }>({
    queryKey: ["assayExternalCheck"],
    queryFn: async ({ signal }) => {
      const response = await fetch(reportUrl, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    },
    staleTime: Infinity,
  });
  const entry = checkedOxides[oxide];
  const label = oxideLabels[oxide].display;
  const rows = useMemo(
    () => (report.data?.predictions ?? []).filter(row => row.oxide === oxide).sort((a, b) => b.truth - a.truth),
    [report.data, oxide],
  );

  const { data, layout } = useMemo(() => {
    const answered = rows.filter(isAnswered);
    const top = Math.max(1, ...answered.flatMap(row => [row.truth, row.v4_value])) * 1.06;
    const named = new Set(
      [...answered]
        .sort((a, b) => Math.abs(b.v4_value - b.truth) - Math.abs(a.v4_value - a.truth))
        .slice(0, 3),
    );
    const traces: Data[] = [
      {
        x: [0, top], y: [0, top], type: "scatter", mode: "lines", name: "Точное совпадение",
        line: { color: chartColors.muted, width: 1.5, dash: "dash" }, hoverinfo: "skip",
      },
      {
        x: answered.map(row => row.truth), y: answered.map(row => row.v4_value),
        type: "scatter", mode: "text+markers", name: "Стандарт", cliponaxis: false,
        marker: { size: 10, color: chartColors.observed, opacity: 0.8, line: { color: chartColors.surface, width: 1 } },
        text: answered.map(row => named.has(row) ? row.target : ""),
        textposition: answered.map(row => row.truth > top / 2 ? "middle left" as const : "middle right" as const),
        textfont: { color: chartColors.ink, size: 12 },
        hoverinfo: "text",
        hovertext: answered.map(row =>
          `<b>${row.target}</b><br>Паспорт: ${percent(row.truth)}%<br>Оценка: ${percent(row.v4_value)}%` +
          `<br>Интервал 95%: ${percent(row.v4_low)}–${percent(row.v4_high)}%`),
      },
    ];
    // Fixed axes: scrolling the page over the chart must not zoom it.
    const axis = { range: [0, top] as [number, number], fixedrange: true, ticksuffix: "%" };
    const chartLayout: Partial<Layout> = {
      height: 430,
      xaxis: { ...axis, title: { text: `Паспортное содержание ${label}, мас.%` } },
      yaxis: { ...axis, title: { text: "Оценка модели, мас.%" } },
    };
    return { data: traces, layout: chartLayout };
  }, [rows, label]);

  return (
    <section className="panel assay-validation" id="assay-check" aria-labelledby="assay-check-title">
      <h2 id="assay-check-title">Проверка оценок состава</h2>
      <p>Модель оксидов один раз проверили на 71 стандарте более поздней серии измерений ChemCam. Этих образцов она не видела, а критерии записали до загрузки спектров. Чем ближе точка к пунктиру, тем точнее оценка.</p>
      <div className="assay-oxides" role="group" aria-label="Оксид на графике">
        {order.map(id => {
          const { confirmed } = checkedOxides[id].verdict;
          return <button key={id} type="button" className="pill" aria-pressed={id === oxide} onClick={() => setOxide(id)}>
            {oxideLabels[id].display}
            <span className={confirmed ? "status-success" : "status-warning"}>{confirmed ? "подтверждён" : "не подтверждён"}</span>
          </button>;
        })}
      </div>
      <div className="assay-validation-grid">
        <div className="assay-validation-chart">
          {report.isPending && <Loading>Загрузка результатов проверки...</Loading>}
          {report.isError && <div className="notice notice-error" role="alert">
            <span>Не удалось загрузить точки графика.</span>
            <button type="button" className="button button-small" onClick={() => void report.refetch()}>Повторить</button>
          </div>}
          {report.isSuccess && <Chart data={data} layout={layout}
            label={`Оценка ${label} против паспортного содержания: ${entry.v4.answered} стандартов`} />}
        </div>
        <div className="assay-validation-result" aria-live="polite">
          <h3>{label}: {entry.verdict.confirmed ? "результат подтверждён" : "результат не подтверждён"}</h3>
          <p>{notes[oxide]}</p>
          <dl>
            <div><dt>Ответы модели</dt><dd>{entry.v4.answered} из {entry.v4.eligible}</dd></div>
            <div><dt>Средняя ошибка</dt><dd>{number(entry.v4.mae)} п.п.</dd></div>
            <div><dt>Ошибка на прежних 23 стандартах</dt><dd>{number(entry.development_mae)} п.п.</dd></div>
            <div><dt>Ошибка, если всегда называть типичное</dt><dd>{number(entry.v4.constant_mae)} п.п.</dd></div>
            <div><dt>Состав попал в интервал 95%</dt><dd>{number(entry.v4.coverage_95 * 100, 0)}% ответов</dd></div>
          </dl>
          <ul aria-label="Критерии проверки">
            {criteria.map(([key, text]) => {
              const passed = entry.verdict[key];
              return <li key={key} className={passed ? "status-success" : "status-warning"}>
                <Icon name={passed ? "check" : "close"} size={16} />
                <span>{text}<span className="sr-only">: {passed ? "выполнено" : "не выполнено"}</span></span>
              </li>;
            })}
          </ul>
        </div>
      </div>
      <details className="methods-details">
        <summary>Границы проверки и данные</summary>
        <p>Прибор тот же, поэтому работа на другом приборе не проверена. Спектры раньше использовали при разработке профилей распознавания элементов, но не модели оксидов. Модель отказывается отвечать, если образец явно не похож на обучающие или нужные линии не видны. Такие стандарты есть в таблице, но не на графике. Отказ срабатывает не всегда: IlmDV и PurpDV получили ответ с большой ошибкой.</p>
        <div className="table-scroll assay-validation-table" role="region" aria-label={`Стандарты: ${label}`} tabIndex={0}>
          <table className="data-table">
            <caption className="sr-only">Стандарты с известным содержанием {label}</caption>
            <thead><tr><th>Стандарт</th><th className="num">Паспорт, %</th><th className="num">Оценка, %</th><th className="num">Интервал 95%, %</th></tr></thead>
            <tbody>{rows.map(row => <tr key={row.target}>
              <td>{row.target}</td>
              <td className="num">{percent(row.truth)}</td>
              <td className="num">{isAnswered(row) ? percent(row.v4_value) : "нет ответа"}</td>
              <td className="num">{isAnswered(row) ? `${percent(row.v4_low)}–${percent(row.v4_high)}` : "—"}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <a className="methods-source" href={reportUrl} download="chemcam_assay_external_v1_summary.json">
          <Icon name="download" size={16} /> Скачать данные проверки (JSON)
        </a>
      </details>
    </section>
  );
}
