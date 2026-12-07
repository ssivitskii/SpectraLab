import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api, type InstrumentProfileInfo, type MeasuredPredictionResponse } from "../api/client";
import { SeriesProfileCard } from "../components/SeriesProfileCard";

const profile = {
  profile_id: "calcium-v4",
  instrument_id: "chemcam-lanl-testbed",
  supported_elements: ["Na", "Mg", "Ca", "Fe"],
  ready: true,
} as InstrumentProfileInfo;

const result = {
  prediction_id: "a".repeat(32),
  instrument_id: "chemcam-lanl-testbed",
  detected_elements: ["Ca"],
  predictions: [
    { element: "Ca", status: "evaluated", accepted: true, detected: true, score: 0.91, threshold: 0.68, line_snr: 40, reason: null },
    { element: "Mg", status: "evaluated", accepted: false, detected: null, score: null, threshold: 0.99, line_snr: 1.1, reason: "low_snr" },
  ],
} as unknown as MeasuredPredictionResponse;

function mount(recordedInstrument?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SeriesProfileCard seriesId="s1" recordedInstrument={recordedInstrument} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.restoreAllMocks());

it("runs the profile only after the instrument is confirmed and links to the full record", async () => {
  vi.spyOn(api, "instrumentProfile").mockResolvedValue(profile);
  const run = vi.spyOn(api, "seriesMeasuredProfile").mockResolvedValue(result);
  const user = userEvent.setup();
  mount("unspecified-instrument");

  const button = await screen.findByRole("button", { name: /Распознать элементы/ });
  expect(button).toBeDisabled();
  expect(screen.getByText(/среднему выстрелов/)).toBeInTheDocument();
  await user.click(screen.getByRole("checkbox", { name: /стенде ChemCam LANL/ }));
  await user.click(button);

  expect(run).toHaveBeenCalledWith("s1", { profile_id: "calcium-v4", instrument_id: "chemcam-lanl-testbed" });
  expect(await screen.findByRole("row", { name: /Ca Оценен Обнаружен/ })).toBeInTheDocument();
  expect(screen.getByRole("row", { name: /Mg .*Не определено/ })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Полный результат/ })).toHaveAttribute(
    "href",
    `/measured?prediction=${"a".repeat(32)}`,
  );
});

it("does not offer the profile for a series recorded on another instrument", async () => {
  vi.spyOn(api, "instrumentProfile").mockResolvedValue(profile);
  const run = vi.spyOn(api, "seriesMeasuredProfile");
  mount("bench-libs-2");

  expect(await screen.findByText("Профиль не подходит для этой серии")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Распознать элементы/ })).toBeNull();
  expect(run).not.toHaveBeenCalled();
});
