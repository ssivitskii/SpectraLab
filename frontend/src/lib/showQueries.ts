import { api } from "../api/client";
import { demoMixture } from "./demoMixture";
import { noises, samples, shifts, type StressMap } from "./stress";
import { loadStressMap } from "./stressMap";
import { stressQuery } from "./stressQuery";

/** The fit shown in the talk is a real calculation on the example of the start screen. */
export const assemblyQuery = {
  queryKey: ["showAssembly"],
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const spectrum = await api.generate(demoMixture);
    const { prediction_id: id } = await api.predict(spectrum.spectrum_id, "builtin-nnls");
    if (!id) throw new Error("Сервер не сохранил результат распознавания.");
    return api.getAssembly(id, { signal });
  },
  staleTime: Infinity,
};
export const mapQuery = {
  queryKey: ["stressMap"],
  queryFn: ({ signal }: { signal: AbortSignal }): Promise<StressMap> => loadStressMap(signal),
  staleTime: Infinity,
};

export const mixture = samples[0];
/** Temperatures of the steps about heating, K. */
export const temperatures = [4000, 7500, 11000];
/** Places of the sliders for the first three steps of the chapter. */
export const places = [{ shift: 0, noise: 0 }, { shift: shifts.length - 1, noise: 0 }, { shift: 0, noise: 3 }];
export const strong = noises[3];

/** Every answer on the way, in the order it is needed. */
export const stressPreload = [
  ...shifts.map((shift) => stressQuery(mixture, shift, null)),
  ...noises.slice(1, 4).map(({ snr }) => stressQuery(mixture, 0, snr)),
];
