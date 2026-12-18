import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { AnalysisSteps } from "../components/AnalysisSteps";

type Props = Parameters<typeof AnalysisSteps>[0];
const ready: Props = { spectrum: "ready", results: [], offline: false };

it.each<[string, Props, RegExp, string]>([
  ["loading", { ...ready, spectrum: "loading" }, /Загружаем спектр/, "Спектр"],
  ["missing spectrum", { ...ready, spectrum: "failed" }, /не открылся/, "Спектр"],
  ["no server", { ...ready, spectrum: "none", offline: true }, /Сервер не отвечает/, "Спектр"],
  ["restoring", { ...ready, busy: "restore", results: [undefined] }, /сохранённый результат/, "Распознавание"],
  ["failed model", { ...ready, results: [undefined] }, /Результат не получен/, "Распознавание"],
  ["second model only", { ...ready, results: [undefined, ["Fe"]] }, /Ответили не все модели/, "Результат"],
  ["two models", { ...ready, results: [["H"], ["Fe"]] }, /Сравните ответы моделей/, "Результат"],
  ["one element", { ...ready, results: [["Fe"]] }, /^Найдено: Fe\./, "Результат"],
  ["nothing found", { ...ready, results: [[]] }, /не доказывает, что элементов нет/, "Результат"],
])("gives fitting advice: %s", (_, props, advice, step) => {
  render(<AnalysisSteps {...props} />);
  expect(screen.getByText(advice)).toBeInTheDocument();
  expect(screen.getByRole("list").querySelector("[aria-current]")).toHaveTextContent(step);
});
