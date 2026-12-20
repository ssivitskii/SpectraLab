import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation, useMatch } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api/client";
import { Analysis } from "./pages/Analysis";
import { Measured } from "./pages/Measured";
import { ShotSeries } from "./pages/ShotSeries";
import { Generator } from "./pages/Generator";
import { Compare } from "./pages/Compare";
import { Methods } from "./pages/Methods";
import { Stress } from "./pages/Stress";
import { Heating } from "./pages/Heating";
import { Experiments } from "./pages/Experiments";
import { BatchAnalysis } from "./pages/BatchAnalysis";
import { SystemStatus } from "./pages/SystemStatus";
import { SourceNotice } from "./components/Feedback";
import { DownloadToast } from "./components/DownloadToast";
import { RouteErrorBoundary } from "./components/RouteErrorBoundary";
import { Icon, SpectrumMark, type IconName } from "./components/Icon";
import "./shell.css";

type Section = { path: string; label: string; hint: string; icon: IconName };
type SectionGroup = { title: string; items: Section[] };

const groups: SectionGroup[] = [
  { title: "Распознать", items: [
    { path: "/analysis", label: "Анализ спектра", hint: "Найти элементы", icon: "spectrum" },
    { path: "/series", label: "Серии выстрелов", hint: "Файлы ChemCam", icon: "series" },
    { path: "/measured", label: "Измерения", hint: "CSV с прибора ChemCam", icon: "sliders" },
    { path: "/batch", label: "Пакетный анализ", hint: "Сразу много файлов", icon: "folder" },
  ] },
  { title: "Изучить", items: [
    { path: "/methods", label: "Как работает анализ", hint: "Схема и модели", icon: "info" },
    { path: "/stress", label: "Сломай модель", hint: "Кто ошибётся первым", icon: "activity" },
    { path: "/heat", label: "Нагрей плазму", hint: "Как рождаются линии", icon: "flame" },
    { path: "/generator", label: "Генератор", hint: "Собрать свой образец", icon: "flask" },
    { path: "/compare", label: "Сравнение спектров", hint: "Наложить два сигнала", icon: "layers" },
  ] },
];
/** Sections a first-time visitor does not need; they stay one click away. */
const service: Section[] = [
  { path: "/experiments", label: "Эксперименты", hint: "Проверки моделей", icon: "experiments" },
  { path: "/system", label: "Состояние системы", hint: "Очереди и хранилище", icon: "activity" },
];
const sections = [...groups.flatMap((group) => group.items), ...service];

const isDemo = Boolean(import.meta.env.VITE_DEMO);
const REPOSITORY = "https://github.com/ssivitskii/SpectraLab";

const Show = lazy(() => import("./pages/Show"));

export function App() {
  // The talk takes the whole window, without the menu and the status line.
  return useMatch("/show")
    ? <RouteErrorBoundary><Suspense fallback={null}><Show /></Suspense></RouteErrorBoundary>
    : <Shell />;
}

function Shell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  // These pages explain their own method; the heated plasma also uses NIST data, not the teaching reference.
  const isGuide = location.pathname === "/methods" || location.pathname === "/heat";
  const current = sections.find((section) => section.path === location.pathname) ?? sections[0];
  const onService = service.includes(current);
  const [serviceOpen, setServiceOpen] = useState(onService);
  useEffect(() => { if (onService) setServiceOpen(true); }, [onService]);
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
      // Measured from the nav itself: a link inside <details> has another offset parent.
      const box = link?.getBoundingClientRect();
      setIndicator(box?.height ? { top: box.top - nav.getBoundingClientRect().top + 10, height: Math.max(box.height - 20, 12) } : null);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [location.pathname]);

  const navigationLink = (section: Section) => (
    <NavLink key={section.path} to={section.path} onClick={() => setMenuOpen(false)}
      state={section.path === "/methods" && location.pathname === "/analysis"
        ? { returnTo: location.pathname + location.search + location.hash } : undefined}>
      <Icon name={section.icon} size={19} />
      <span>{section.label}<small>{section.hint}</small></span>
    </NavLink>
  );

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
            aria-controls="primary-navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            <Icon name={menuOpen ? "close" : "menu"} />
          </button>
        </div>
        <nav ref={navigation} id="primary-navigation" className="primary-navigation" aria-label="Основная навигация" data-open={menuOpen}>
          <span className="nav-indicator" aria-hidden="true"
            style={{ transform: `translateY(${indicator?.top ?? 0}px)`, height: indicator?.height ?? 0, opacity: indicator ? 1 : 0 }} />
          {groups.map((group) => (
            <div className="nav-group" role="group" aria-label={group.title} key={group.title}>
              <p className="nav-title" aria-hidden="true">{group.title}</p>
              {group.items.map(navigationLink)}
            </div>
          ))}
          <details className="nav-service" open={serviceOpen} onToggle={(event) => setServiceOpen(event.currentTarget.open)}>
            <summary><Icon name="settings" size={17} />Для исследователя</summary>
            <div className="nav-group">
              {service.map(navigationLink)}
              <a href={isDemo ? REPOSITORY : "/docs"} target="_blank" rel="noreferrer">
                <Icon name="arrowUpRight" size={19} /><span>{isDemo ? "Код на GitHub" : "Документация API"}</span>
              </a>
            </div>
          </details>
        </nav>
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
              {capabilities.isPending ? "Подключение…" : capabilities.isError ? "Сервер не отвечает" : isDemo ? "Записанные ответы" : "Готово к работе"}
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
            <Route path="/stress" element={<Stress />} />
            <Route path="/heat" element={<Heating />} />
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
                <p>Модель решает, какие элементы из справочника есть в спектре. Их может быть несколько сразу. NNLS сопоставляет спектр со справочными шаблонами; Logistic Regression и Random Forest обучаются на синтетических данных.</p>
                <p>Диапазон длин волн, единицы и шкала определяются профилем сервиса. В генераторе можно отдельно менять аппаратную ширину линий, шаг измерения и шум. Смысл оценки и способ выбора порога зависят от модели.</p>
                <p>Сопоставление со справочной линией помогает проверить, где в спектре есть сигнал. Пустой результат означает, что ни одна оценка модели не достигла порога. Массовое содержание оксидов оценивает отдельная модель, откалиброванная на измерениях ChemCam LANL. Независимая финальная проверка с контрольными образцами для Fe и Mg остаётся открытой.</p>
                </>}
                {capabilities.data && <details className="control-details"><summary>Справочник и версии схем</summary><pre>{JSON.stringify({ reference: capabilities.data.reference, schema_versions: capabilities.data.schema_versions, range: capabilities.data.spectrum }, null, 2)}</pre></details>}
              </div>
            </details>
          </section>}
        </main>
      </div>
    </div>
  );
}
