import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api/client";
import { Analysis } from "./pages/Analysis";
import { Measured } from "./pages/Measured";
import { ShotSeries } from "./pages/ShotSeries";
import { Generator } from "./pages/Generator";
import { Compare } from "./pages/Compare";
import { Methods } from "./pages/Methods";
import { Experiments } from "./pages/Experiments";
import { BatchAnalysis } from "./pages/BatchAnalysis";
import { SystemStatus } from "./pages/SystemStatus";
import { SourceNotice } from "./components/Feedback";
import { DownloadToast } from "./components/DownloadToast";
import { RouteErrorBoundary } from "./components/RouteErrorBoundary";
import { Icon, SpectrumMark, type IconName } from "./components/Icon";
import "./shell.css";

const sections: { path: string; label: string; icon: IconName }[] = [
  { path: "/analysis", label: "Анализ спектра", icon: "spectrum" },
  { path: "/compare", label: "Сравнение спектров", icon: "layers" },
  { path: "/measured", label: "Измерения", icon: "sliders" },
  { path: "/series", label: "Серии выстрелов", icon: "series" },
  { path: "/generator", label: "Генератор", icon: "flask" },
  { path: "/experiments", label: "Эксперименты", icon: "experiments" },
  { path: "/batch", label: "Пакетный анализ", icon: "layers" },
  { path: "/system", label: "Состояние системы", icon: "activity" },
];

const isDemo = Boolean(import.meta.env.VITE_DEMO);
const REPOSITORY = "https://github.com/ssivitskii/SpectraLab";

export function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const isGuide = location.pathname === "/methods";
  const current = isGuide ? { path: "/methods", label: "Как работает анализ" }
    : sections.find((section) => section.path === location.pathname) ?? sections[0];
  const usesSpectrumCatalog =
    location.pathname !== "/measured" &&
    location.pathname !== "/system" &&
    location.pathname !== "/series" && !isGuide;
  const capabilities = useQuery({ queryKey: ["capabilities"], queryFn: ({ signal }) => api.capabilities({ signal }) });
  const profile = capabilities.data?.spectrum;
  useEffect(() => { document.title = current.label + " · SpectraLab"; }, [current.label]);
  const navigation = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const nav = navigation.current;
    if (!nav) return;
    const place = () => {
      const link = nav.querySelector<HTMLElement>("a.active");
      setIndicator(link ? { top: link.offsetTop + 10, height: Math.max(link.offsetHeight - 20, 12) } : null);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [location.pathname]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#workspace">К рабочей области</a>
      <DownloadToast />
      <aside className="sidebar" onKeyDown={(event) => {
        if (menuOpen && event.key === "Escape") {
          setMenuOpen(false);
          menuButton.current?.focus();
        }
      }}>
        <div className="sidebar-brand-row">
          <Link className="brand" to="/analysis" aria-label="SpectraLab" onClick={() => setMenuOpen(false)}>
            <SpectrumMark /><span>Spectra<span className="brand-lab">Lab</span></span>
          </Link>
          <button ref={menuButton} className="mobile-menu" type="button" aria-label={menuOpen ? "Закрыть меню" : "Открыть меню"}
            aria-controls="primary-navigation shell-resources" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            <Icon name={menuOpen ? "close" : "menu"} />
          </button>
        </div>
        <nav ref={navigation} id="primary-navigation" className="primary-navigation" aria-label="Основная навигация" data-open={menuOpen}>
          <span className="nav-indicator" aria-hidden="true"
            style={{ transform: `translateY(${indicator?.top ?? 0}px)`, height: indicator?.height ?? 0, opacity: indicator ? 1 : 0 }} />
          {sections.map((section) => (
            <NavLink key={section.path} to={section.path} onClick={() => setMenuOpen(false)}>
              <Icon name={section.icon} size={19} /><span>{section.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom" id="shell-resources" data-open={menuOpen}>
          <NavLink to="/methods" state={location.pathname === "/analysis" ? { returnTo: location.pathname + location.search + location.hash } : undefined}
            onClick={() => setMenuOpen(false)}><Icon name="info" size={18} />Как работает анализ</NavLink>
          <a href={isDemo ? REPOSITORY : "/docs"} target="_blank" rel="noreferrer"><Icon name="arrowUpRight" size={18} />{isDemo ? "Код на GitHub" : "Документация API"}</a>
        </div>
      </aside>
      <div className="app-content">
        <header className="context-bar">
          <div className="shell-location"><Icon name="grid" size={16} />{isDemo ? "Демонстрация" : "Локальная лаборатория"}</div>
          <div className="context-details">
            {usesSpectrumCatalog && profile && (
              <span className="context-medium" title="Диапазон и шкала базового профиля">
                {profile.wavelength_start_nm}–{profile.wavelength_end_nm} {profile.units === "nm" ? "нм" : profile.units}
                <span aria-hidden="true"> · </span>
                {profile.wavelength_medium === "vacuum" ? "вакуум" : profile.wavelength_medium === "air" ? "воздух" : profile.wavelength_medium}
              </span>
            )}
            <span className={"connection " + (capabilities.isError ? "connection-error" : capabilities.isPending ? "connection-pending" : "connection-ready")} role="status">
              <span className="connection-indicator" aria-hidden="true" />
              {capabilities.isPending ? "Подключение…" : capabilities.isError ? "API недоступен" : isDemo ? "Записанные ответы" : "API доступен"}
            </span>
            {capabilities.isError && <button className="icon-button" aria-label="Повторить подключение к API" onClick={() => void capabilities.refetch()}><Icon name="refresh" size={17} /></button>}
          </div>
        </header>
        <main id="workspace" tabIndex={-1}>
          {isDemo && <p className="notice demo-notice" role="note">
            <Icon name="info" size={18} />
            <span>Это демонстрация без сервера. Ответы настоящих моделей записаны при сборке сайта, поэтому работают готовые примеры. Чтобы проверить свои данные, <a href={REPOSITORY} target="_blank" rel="noreferrer">запустите проект локально</a>.</span>
          </p>}
          <div className="route-view" key={location.pathname}>
          <RouteErrorBoundary>
          <Routes>
            <Route path="/analysis" element={<Analysis />} />
            <Route path="/compare" element={<Compare />} />
            <Route path="/methods" element={<Methods />} />
            <Route path="/measured" element={<Measured />} />
            <Route path="/series" element={<ShotSeries />} />
            <Route path="/generator" element={<Generator />} />
            <Route path="/experiments" element={<Experiments />} />
            <Route path="/batch" element={<BatchAnalysis />} />
            <Route path="/system" element={<SystemStatus />} />
            <Route path="*" element={<Navigate to="/analysis" replace />} />
          </Routes>
          </RouteErrorBoundary>
          </div>
          {usesSpectrumCatalog && <div className="research-context"><SourceNotice source={capabilities.data ? String(capabilities.data.reference.source ?? "") : undefined} /></div>}
          {!isGuide && <section className="methodology-section" aria-label="Методика и происхождение">
            <details className="methodology" id="methodology">
              <summary><Icon name="info" size={18} />Методика и ограничения</summary>
              <div className="details-body">
                {current.path === "/compare" ? <>
                  <p>Обе оси переводятся в вакуумные длины волн. Для сравнения используются участки, измеренные в обоих спектрах. Если расстояние между отсчётами больше трёх медианных шагов соседних интервалов, этот интервал пропускается.</p>
                  <p>Одиночный отсчёт, который более чем в 20 раз выше остального сигнала, считается артефактом и исключается. Затем каждый сигнал нормируется на собственную максимальную абсолютную интенсивность в общих полосах. Поэтому совпадающие формы могут иметь разную исходную яркость. В выгрузке JSON есть оба коэффициента нормировки, контрольные суммы сигналов и версия расчёта.</p>
                </> : <>
                <p>Задача multi-label для классов выбранного справочника. Несколько элементов могут присутствовать одновременно. NNLS сопоставляет спектр со справочными шаблонами; Logistic Regression и Random Forest обучаются на синтетических данных.</p>
                <p>Диапазон длин волн, единицы и шкала определяются профилем сервиса. В генераторе можно отдельно менять аппаратную ширину линий, шаг измерения и шум. Смысл оценки и способ выбора порога зависят от модели.</p>
                <p>Сопоставление со справочной линией помогает проверить, где в спектре есть сигнал. Пустой результат означает, что ни одна оценка модели не достигла порога. Массовое содержание оксидов оценивает отдельная модель, откалиброванная на измерениях ChemCam LANL. Независимая финальная проверка с контрольными образцами для Fe и Mg остаётся открытой.</p>
                </>}
              </div>
            </details>
            {capabilities.data && <details className="methodology"><summary><Icon name="file" size={18} />Справочник и версии схем</summary><pre>{JSON.stringify({ reference: capabilities.data.reference, schema_versions: capabilities.data.schema_versions, range: capabilities.data.spectrum }, null, 2)}</pre></details>}
          </section>}
        </main>
      </div>
    </div>
  );
}
