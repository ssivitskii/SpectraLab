/// <reference types="vite/client" />
import { useLayoutEffect } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { AssayValidation } from "../components/AssayValidation";
import { Icon, type IconName } from "../components/Icon";
import { LibsScene } from "../components/LibsScene";
import { LineFeatureExample } from "../components/LineFeatureExample";
import { modelMethod, modelMethods } from "../modelMethods";
import driftReport from "../../../docs/line_classifier_v1_summary.json?url";
import "./Methods.css";

const stages: { name: string; icon: IconName; text: string }[] = [
  { name: "Спектр", icon: "spectrum", text: "Прибор записывает интенсивность света для каждой длины волны." },
  { name: "Признаки", icon: "layers", text: "Метод использует форму всей кривой или измеряет сигнал в окнах вокруг известных линий." },
  { name: "Оценка", icon: "sliders", text: "Каждый элемент получает своё число. Его смысл зависит от выбранной модели." },
  { name: "Решение", icon: "check", text: "Когда оценка достигает порога элемента, он попадает в список обнаруженных." },
];

const driftExamples = [
  { name: "По окнам линий", method: "line-logistic", value: 0.994 },
  { name: "По всему спектру", method: "logistic-ovr", value: 0.493 },
];

export function Methods() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  useLayoutEffect(() => {
    const target = document.getElementById(window.location.hash.slice(1));
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  }, []);
  const returnTo = location.state?.returnTo;
  const canReturn = typeof returnTo === "string" && /^\/analysis(?:[?#]|$)/.test(returnTo);
  const selected = params.get("model") || "builtin-nnls";
  const method = modelMethod(selected);

  function chooseMethod(id: string) {
    const next = new URLSearchParams(params);
    next.set("model", id);
    setParams(next, { preventScrollReset: true, state: canReturn ? { returnTo } : null });
  }

  return (
    <article className="methods-page">
      <header className="page-title">
        <div>
          <h1>Как работает анализ</h1>
          <p>В базовом профиле SpectraLab ищет в спектре H, He, Na, Mg, Ca и Fe. В одной смеси могут обнаружиться сразу несколько элементов.</p>
        </div>
        <Link className="button" to={canReturn ? returnTo : "/analysis"}>
          {canReturn ? "Вернуться к анализу" : "Открыть анализ"} <Icon name="arrowRight" size={16} />
        </Link>
      </header>

      <LibsScene />

      <section className="panel methods-flow" aria-labelledby="methods-flow-title">
        <h2 id="methods-flow-title">От сигнала к решению</h2>
        <ol>
          {stages.map(stage => <li key={stage.name}>
            <div className="methods-stage-icon"><Icon name={stage.icon} size={22} /></div>
            <h3>{stage.name}</h3>
            <p>{stage.text}</p>
          </li>)}
        </ol>
      </section>

      <section className="panel methods-model" aria-label="Описание модели">
        <header className="methods-model-heading">
          <h2>Методы распознавания</h2>
          <label htmlFor="methods-picker">Модель распознавания
            <select id="methods-picker" value={selected} onChange={event => chooseMethod(event.target.value)}>
              {!method && <option value={selected}>{selected}</option>}
              {modelMethods.map(item => <option key={item.id} value={item.id}>{item.title} · {item.id}</option>)}
            </select>
          </label>
        </header>
        {method ? <div key={method.id}>
          <h3 className="methods-model-title">{method.title}</h3>
          <p className="methods-algorithm">{method.algorithm}</p>
          <dl className="methods-model-columns">
            <div><dt>Что подаётся на вход</dt><dd>{method.features}</dd></div>
            <div><dt>Исходная оценка модели</dt><dd>{method.score}</dd></div>
          </dl>
          <details className="methods-details">
            <summary>Обучение и ограничения</summary>
            <p>{method.training}</p>
            <p>{method.limitation}</p>
          </details>
          {(method.id === "line-logistic" || method.id === "line-logistic-robust") && <LineFeatureExample />}
        </div> : <div className="methods-unknown">
          <h3 className="methods-model-title">Описание модели отсутствует</h3>
          <p>Для идентификатора <code>{selected}</code> в этой версии справочника нет карточки. Оценки, пороги и версия сохранённого расчёта доступны в его результате анализа.</p>
        </div>}
      </section>

      <section className="panel methods-evidence" aria-labelledby="methods-evidence-title">
        <h2 id="methods-evidence-title">Как проверяли качество</h2>
        <div className="methods-evidence-grid">
          <figure className="methods-experiment">
            <figcaption>Micro-F1 при сдвиге линий на <strong>0,75 нм</strong></figcaption>
            <p>На синтетических спектрах сравнили две логистические модели. Состав смесей был известен заранее.</p>
            <dl aria-label="Средний micro-F1 при сдвиге 0,75 нм" className="methods-benchmark">
              {driftExamples.map(row => <div key={row.method}>
                <dt>{row.name} <code>{row.method}</code></dt>
                <dd>
                  <span className="methods-meter" aria-hidden="true"><i style={{ width: row.value * 100 + "%" }} /></span>
                  <strong>{row.value.toLocaleString("ru", { minimumFractionDigits: 3 })}</strong>
                </dd>
              </div>)}
            </dl>
            <p><b>Micro-F1</b> учитывает и пропущенные элементы, и ложные обнаружения по всем классам вместе. Значение 1 означает, что все решения верны.</p>
            <details className="methods-details">
              <summary>Условия эксперимента и данные</summary>
              <p>В каждой серии использовали 18 фиксированных составов, отношение сигнала к шуму 10 дБ и аппаратную ширину линии 0,5 нм. На графике среднее по пяти парным запускам. Пороги выбрали заранее на отдельной выборке.</p>
              <a className="methods-source" href={driftReport} download="line_classifier_v1_summary.json">
                <Icon name="download" size={16} /> Скачать данные эксперимента (JSON)
              </a>
            </details>
          </figure>
          <div className="methods-field">
            <h3>Измерения ChemCam</h3>
            <p>При разработке приборных профилей отдельно исследовали 202 измерения 199 физических материалов. Повторные наблюдения связанных образцов оставляли в одной группе при разделении данных.</p>
            <h3>Независимая проверка Fe и Mg</h3>
            <p>Она остаётся открытой. Нужны внешние материалы с подтверждённым составом, включая контрольные образцы с известным верхним пределом содержания железа или магния. Модель и пороги фиксируют до просмотра этих спектров.</p>
          </div>
        </div>
      </section>

      <AssayValidation />
    </article>
  );
}
