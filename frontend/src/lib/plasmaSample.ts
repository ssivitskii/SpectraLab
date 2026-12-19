import { parseSeriesCsvPreview } from "../api/client";
import { atomShares, buildPlasma, type PlasmaParticles } from "./plasmaData";
import { loadRealSample, realSample } from "./realSample";

export const sampleShares = atomShares(realSample.composition);

async function loadParticles(): Promise<PlasmaParticles> {
  const { previewWavelengths, previewShots } = parseSeriesCsvPreview(await (await loadRealSample()).text());
  const particles = buildPlasma(previewWavelengths, previewShots, realSample.composition);
  if (!particles) throw new Error("В файле образца нет спектров.");
  return particles;
}

/** The particles are heavy to build, so the flight and the talk share them. */
export const flightQuery = { queryKey: ["plasma-flight"], queryFn: loadParticles, staleTime: Infinity, retry: false };
