import { lazy, Suspense, useCallback, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { AtomField } from "./AtomField";
import { ErrorNotice } from "./Feedback";
import { elementNames } from "../elementNames";
import { Icon, type IconName } from "./Icon";
import { SpectralHero } from "./SpectralHero";
import { heroIgniteDelay } from "../lib/spectralHero";
import "./AnalysisWelcome.css";

const PlasmaFlight = lazy(() => import("./PlasmaFlight"));
const demoMixture = ["H", "Na", "Fe"] as const;

const paths: { to: string; icon: IconName; title: string; text: string }[] = [
  { to: "/series", icon: "series", title: "Проверить реальный образец", text: "Настоящее измерение ChemCam и паспортный состав для сверки" },
  { to: "/stress", icon: "activity", title: "Сломать модель", text: "Добавьте шум и сдвиг и смотрите, кто ошибётся первым" },
  { to: "/heat", icon: "flame", title: "Нагреть плазму", text: "Двигайте температуру: одни линии гаснут, другие разгораются" },
  { to: "/generator", icon: "flask", title: "Собрать свой образец", text: "Выберите элементы и посмотрите, какой у них спектр" },
  { to: "/compare", icon: "layers", title: "Сравнить два спектра", text: "Наложите сигналы и найдите, где они расходятся" },
  { to: "/methods#libs", icon: "info", title: "Как получают спектр", text: "Анимированная схема: от лазерного импульса до линий" },
];

type AnalysisWelcomeProps = {
  onDemo: () => void;
  loading: boolean;
  disabled: boolean;
  error: Error | null;
};

export function AnalysisWelcome({ onDemo, loading, disabled, error }: AnalysisWelcomeProps) {
  const [flight, setFlight] = useState(false);
  const closeFlight = useCallback(() => setFlight(false), []);
  return (
    <div className="analysis-welcome">
      {!flight && <AtomField />}
      {flight && <Suspense fallback={null}><PlasmaFlight onClose={closeFlight} /></Suspense>}
      <div className="analysis-welcome-layout">
        <div className="analysis-welcome-intro">
          <p className="analysis-welcome-source"><Icon name="flask" size={18} /> Синтетический пример</p>
          <h2>Какие элементы есть в образце?</h2>
          <p className="analysis-welcome-description">
            Лазер превращает крошечный участок образца в светящуюся плазму. Каждый элемент светится своими
            цветами, и по ним программа узнаёт состав. Начните с примера: в нём водород, натрий и железо.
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
          <Link className="button" to="/show" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => {})}>
            <Icon name="projector" size={16} />Презентация проекта
          </Link>
          <button type="button" className="flight-open" aria-haspopup="dialog" onClick={() => setFlight(true)}>
            <Icon name="play" size={16} />Полёт в плазму
          </button>
          <ErrorNotice error={error} />
        </div>
      </div>
      <nav className="welcome-paths" aria-label="Что ещё можно сделать">
        <h2>Что ещё можно сделать</h2>
        <ul>
          {paths.map(({ to, icon, title, text }, index) => (
            <li key={to}>
              <Link to={to} aria-labelledby={`welcome-path-${index}`} aria-describedby={`welcome-path-text-${index}`}>
                <Icon name={icon} size={22} />
                <strong id={`welcome-path-${index}`}>{title}</strong>
                <span id={`welcome-path-text-${index}`}>{text}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
