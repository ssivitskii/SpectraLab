import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ErrorNotice } from "./Feedback";
import { elementNames } from "../elementNames";
import { Icon } from "./Icon";
import { SpectralHero } from "./SpectralHero";
import { heroIgniteDelay } from "../lib/spectralHero";
import "./AnalysisWelcome.css";

const demoMixture = ["H", "Na", "Fe"] as const;

type AnalysisWelcomeProps = {
  onDemo: () => void;
  loading: boolean;
  disabled: boolean;
  error: Error | null;
};

export function AnalysisWelcome({ onDemo, loading, disabled, error }: AnalysisWelcomeProps) {
  return (
    <div className="analysis-welcome">
      <div className="analysis-welcome-layout">
        <div className="analysis-welcome-intro">
          <p className="analysis-welcome-source"><Icon name="flask" size={18} /> Синтетический пример</p>
          <h2>Какие элементы есть в образце?</h2>
          <p className="analysis-welcome-description">
            Откройте спектр смеси и сравните исходный состав с элементами, которые найдёт модель.
          </p>
        </div>
        <figure className="analysis-welcome-mixture">
          <figcaption>Исходный состав смеси</figcaption>
          <ul>
            {demoMixture.map((symbol) => (
              <li key={symbol} data-element={symbol} style={{ "--ignite-delay": `${heroIgniteDelay(symbol)}s` } as CSSProperties}>
                <span className="analysis-welcome-symbol">{symbol}</span>
                <span className="analysis-welcome-name">{elementNames[symbol]}</span>
              </li>
            ))}
          </ul>
        </figure>
        <div className="analysis-welcome-spectrum"><SpectralHero /></div>
        <div className="analysis-welcome-controls">
          <button type="button" className="primary" onClick={onDemo} disabled={disabled || loading}>
            {loading ? "Генерация примера…" : "Открыть пример H · Na · Fe"}
            <Icon name="arrowRight" size={18} />
          </button>
          <Link className="button" to="/compare"><Icon name="layers" size={16} />Сравнить два спектра</Link>
          <Link className="button" to="/methods#libs"><Icon name="info" size={16} />Как получают спектр</Link>
          <small role="status">{loading ? "Готовим спектр" : "Спектр ещё не выбран"}</small>
          <ErrorNotice error={error} />
        </div>
      </div>
    </div>
  );
}
