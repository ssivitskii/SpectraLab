import reportUrl from "../../../reports/presentation_data_v1/summary.json?url";
import type { PresentationData } from "./spectraPicture";

/** Made by scripts/report_presentation_data.py. */
export const presentationDataQuery = {
  queryKey: ["presentation-data"],
  queryFn: async ({ signal }: { signal: AbortSignal }): Promise<PresentationData> => {
    const response = await fetch(reportUrl, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  },
  staleTime: Infinity,
};
