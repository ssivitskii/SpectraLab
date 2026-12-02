import { demoLines } from "./demoLines";

/**
 * Schematic emission spectrum of the H · Na · Fe demo mixture, drawn from the app's
 * teaching reference (demo_fixture). Heights are relative intensities scaled per element.
 */
export type HeroLine = { element: "H" | "Na" | "Fe"; nm: number; height: number };

const elementScale: Record<HeroLine["element"], number> = { H: 1, Na: 0.9, Fe: 0.55 };

export const heroLines: HeroLine[] = demoLines
  .filter((line): line is typeof line & { element: HeroLine["element"] } => line.element in elementScale)
  .map((line) => ({ element: line.element, nm: line.nm, height: (line.relative / 100) * elementScale[line.element] }))
  .sort((a, b) => a.nm - b.nm);

export const START = 350;
export const END = 800;
export const WIDTH = 720;
export const PLOT_TOP = 28;
export const PLOT_BOTTOM = 150;
export const RIBBON_Y = 166;
export const RIBBON_H = 22;
/** Seconds: the scan sweeps the range once; each line ignites as the scan passes it. */
export const SCAN_START = 0.25;
export const SCAN_DURATION = 1.7;

export const heroX = (nm: number) => ((nm - START) / (END - START)) * WIDTH;
export const igniteAt = (nm: number) => SCAN_START + ((nm - START) / (END - START)) * SCAN_DURATION;

/** Delay (s) at which an element's strongest line ignites, for syncing other UI. */
export function heroIgniteDelay(element: HeroLine["element"]): number {
  const strongest = heroLines.filter((line) => line.element === element).sort((a, b) => b.height - a.height)[0];
  return strongest ? igniteAt(strongest.nm) : 0;
}

