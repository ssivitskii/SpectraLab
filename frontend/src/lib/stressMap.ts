import mapUrl from "../../../reports/model_stress_v1/summary.json?url";
import type { StressMap } from "./stress";

export async function loadStressMap(signal: AbortSignal): Promise<StressMap> {
  const response = await fetch(mapUrl, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
