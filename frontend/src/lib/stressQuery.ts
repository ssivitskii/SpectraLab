import { api } from "../api/client";

export const stressQuery = (elements: string[], shift: number, snr: number | null) => ({
  queryKey: ["stress", elements, shift, snr],
  queryFn: ({ signal }: { signal: AbortSignal }) => api.stress(elements, shift, snr, { signal }),
  staleTime: Infinity,
});
