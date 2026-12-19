import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api, type PredictionAssembly } from "../api/client";
import { elementNames } from "../elementNames";
import { assemblyEnds, drawAssembly } from "../lib/assemblyScene";
import { ErrorNotice, Loading } from "./Feedback";
import { Icon } from "./Icon";
import { elementColor } from "./peakExamples";
import type { SceneDraw } from "./sceneClock";
import { StagedScene } from "./StagedScene";
import "./NnlsAssembly.css";

const two = new Intl.NumberFormat("ru", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const small = (value: number) => (value > 0 && value < 0.005 ? "меньше 0,01" : two.format(value));
const percent = (value: number) => `${Math.round(value * 100)}%`;

type Component = PredictionAssembly["components"][number];

function ScoreMeter({ component, scale }: { component: Component; scale: number }) {
  return (
    <span className="assembly-meter" aria-hidden="true" style={{ "--element": elementColor(component.element) } as CSSProperties}>
      <i style={{ width: `${(100 * Math.max(0, component.score)) / scale}%` }} />
      <b style={{ left: `${(100 * component.threshold) / scale}%` }} />
    </span>
  );
}

function AssemblyScene({ assembly }: { assembly: PredictionAssembly }) {
  const { components, fit_quality: quality } = assembly;
  const detected = components.filter((component) => component.detected);
  const rest = components.filter((component) => !component.detected);
  const ends = useMemo(() => assemblyEnds(detected.length), [detected.length]);
  const draw = useCallback<SceneDraw>((...frame) => drawAssembly(assembly, ...frame), [assembly]);
  const scale = 1.08 * Math.max(...components.flatMap(({ score, threshold }) => [score, threshold]));

  // The button that opened the scene is gone: bring the scene up and let the arrow keys work at once.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scene = root.current?.querySelector("section");
    scene?.focus({ preventScroll: true });
    scene?.scrollIntoView?.({ block: "start" });
  }, []);

  const steps = [
    { name: "Спектр", text: "Сверху исходный сигнал. Модель ищет, из спектров каких элементов его можно сложить." },
    ...detected.map((component) => ({
      name: `${component.element} · ${elementNames[component.element] ?? component.element}`,
      text: <>
        Вес {two.format(component.weight)} × совпадение {percent(quality)} = оценка {two.format(component.score)}.
        Порог {two.format(component.threshold)} пройден.
        <ScoreMeter component={component} scale={scale} />
      </>,
    })),
    {
      name: "Остаток",
      text: <>
        Белая линия посередине — то, что сумма не объяснила.
        {rest.length > 0 && <> Порог не прошли: {rest.map(({ element, score }) => `${(elementNames[element] ?? element).toLowerCase()} (${small(score)})`).join(", ")}.</>}
      </>,
    },
  ];

  return (
    <div ref={root}><StagedScene title="Как модель собрала спектр" ends={ends} draw={draw} steps={steps}
      label={`Сборка спектра из шаблонов: ${detected.map(({ element }) => element).join(", ") || "ни один элемент не прошёл порог"}. Совпадение ${percent(quality)}.`}
      note="Кривые и веса взяты из расчёта этого результата. Модель подбирает все веса сразу, здесь шаблоны добавлены по очереди для наглядности. Совпадение 100% означало бы, что сумма повторяет сигнал вместе с шумом." /></div>
  );
}

/** Only NNLS works this way; the other models have no templates to add up. */
export function NnlsAssembly({ predictionId }: { predictionId: string }) {
  const [open, setOpen] = useState(false);
  const assembly = useQuery({
    queryKey: ["prediction-assembly", predictionId],
    queryFn: ({ signal }) => api.getAssembly(predictionId, { signal }),
    enabled: open,
    staleTime: Infinity,
  });
  if (!open)
    return (
      <button type="button" className="assembly-open" onClick={() => setOpen(true)}>
        <Icon name="play" size={16} />
        Показать, как модель собрала спектр
      </button>
    );
  return (
    <div className="assembly">
      {assembly.isPending && <Loading />}
      <ErrorNotice error={assembly.error} />
      {assembly.data && <AssemblyScene assembly={assembly.data} />}
    </div>
  );
}
