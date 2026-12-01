import { useState } from "react";
import sample from "./lineFeatureExample.json";
import "./LineFeatureExample.css";

const format = new Intl.NumberFormat("ru", { maximumFractionDigits: 3 });
const radius = sample.stepsPerSide * sample.stepNm;
const x = (offset: number) => 600 * (offset + radius) / (2 * radius);
const samplePath = Array.from({ length: 2 * sample.stepsPerSide + 1 }, (_, index) => {
  const offset = (index - sample.stepsPerSide) * sample.stepNm;
  const delta = (sample.referenceNm + offset - sample.peakNm) / sample.sigmaNm;
  const value = sample.background + sample.amplitude * Math.exp(-0.5 * delta ** 2);
  return `${index === 0 ? "M" : "L"}${x(offset)},${101 - value * 95}`;
}).join(" ");

export function LineFeatureExample() {
  const [index, setIndex] = useState(0);
  const window = sample.windows[index];
  const widthLabel = format.format(window.halfWidthNm);
  return (
    <section className="line-feature-example" aria-label="Пример расчёта признаков">
      <h3>Как одна линия даёт шесть признаков</h3>
      <p>У учебной линии центр окна — 500 нм, а вершина пика сдвинута на 0,15 нм. Измените ширину окна и посмотрите, как изменятся два измерения интенсивности.</p>
      <div className="feature-window-controls" role="group" aria-label="Полуширина окна">
        <span>Полуширина окна</span>
        {sample.windows.map((w, i) => <button key={w.halfWidthNm} type="button" aria-pressed={i === index}
          onClick={() => setIndex(i)}>±{format.format(w.halfWidthNm)} нм</button>)}
      </div>
      <figure>
        <figcaption><span className="feature-window-key">Окно линии</span><span className="feature-side-key">Окна фона</span></figcaption>
        <svg viewBox="0 0 600 104" preserveAspectRatio="none" role="img"
          aria-label={`Синтетический пик около 500 нм. Центральное окно ±${widthLabel} нм. Уровень фона измеряется по двум боковым участкам.`}>
          {[-sample.sideOuterNm, sample.sideInnerNm].map(start =>
            <rect className="feature-side-band" key={start} x={x(start)} y="0" height="104"
              width={x(sample.sideOuterNm) - x(sample.sideInnerNm)} />)}
          <rect className="feature-central-band" x={x(-window.halfWidthNm)} y="0"
            width={x(window.halfWidthNm) - x(-window.halfWidthNm)} height="104" />
          <path className="feature-reference" d="M300 0v104" />
          <path className="feature-curve" d={samplePath} />
        </svg>
        <div className="feature-wavelengths"><span>497 нм</span><span>500 нм</span><span>503 нм</span></div>
      </figure>
      <dl className="feature-readings" aria-live="polite">
        <div><dt>90-й процентиль над фоном</dt><dd>{format.format(Math.sinh(window.p90Feature) / 20)}</dd></div>
        <div><dt>Средняя интенсивность над фоном</dt><dd>{format.format(Math.sinh(window.meanFeature) / 20)}</dd></div>
      </dl>
      <p>Фон — медиана отсчётов в боковых окнах. 90-й процентиль показывает уровень, ниже или на котором лежит примерно 90% отсчётов окна. В широкое окно попадает больше слабого сигнала, поэтому среднее снижается.</p>
      <details>
        <summary>Значения на входе масштабирования</summary>
        <p>После вычитания фона к каждому измерению применяется <code>asinh(20 × x)</code>. Для выбранного окна получаются <strong>{format.format(window.p90Feature)}</strong> и <strong>{format.format(window.meanFeature)}</strong>. Три ширины окна дают шесть чисел на линию.</p>
      </details>
    </section>
  );
}
