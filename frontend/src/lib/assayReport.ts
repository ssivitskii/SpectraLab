import reportUrl from "../../../reports/chemcam_assay_external_v1/summary.json?url";

export { reportUrl };
/** One standard of the one-shot check: certified content and the answer of model v4. */
export type CheckRow = {
  target: string;
  oxide: string;
  truth: number;
  v4_value: number | null;
  v4_low: number | null;
  v4_high: number | null;
};
export type AnsweredRow = CheckRow & { v4_value: number; v4_low: number; v4_high: number };
export const isAnswered = (row: CheckRow): row is AnsweredRow => row.v4_value != null;

export const assayReportQuery = {
  queryKey: ["assayExternalCheck"],
  queryFn: async ({ signal }: { signal: AbortSignal }): Promise<{ predictions: CheckRow[] }> => {
    const response = await fetch(reportUrl, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  },
  staleTime: Infinity,
};
