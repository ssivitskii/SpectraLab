/**
 * Lines of the app's teaching reference `demo_fixture` (data/fixtures/demo_lines.csv,
 * vacuum wavelengths). Demonstration values, not NIST data; used only for decorative
 * graphics. A unit test keeps this list identical to the CSV.
 */
export type DemoLine = { element: string; nm: number; relative: number };

export const demoLines: DemoLine[] = [
  { element: "H", nm: 410.174, relative: 30 },
  { element: "H", nm: 434.047, relative: 45 },
  { element: "H", nm: 486.135, relative: 80 },
  { element: "H", nm: 656.281, relative: 100 },
  { element: "He", nm: 388.865, relative: 55 },
  { element: "He", nm: 447.148, relative: 70 },
  { element: "He", nm: 501.568, relative: 42 },
  { element: "He", nm: 587.562, relative: 100 },
  { element: "He", nm: 667.815, relative: 35 },
  { element: "Na", nm: 568.263, relative: 24 },
  { element: "Na", nm: 568.821, relative: 35 },
  { element: "Na", nm: 589.0, relative: 100 },
  { element: "Na", nm: 589.592, relative: 80 },
  { element: "Mg", nm: 383.23, relative: 35 },
  { element: "Mg", nm: 383.829, relative: 45 },
  { element: "Mg", nm: 516.733, relative: 55 },
  { element: "Mg", nm: 517.268, relative: 100 },
  { element: "Mg", nm: 518.362, relative: 80 },
  { element: "Ca", nm: 393.366, relative: 90 },
  { element: "Ca", nm: 396.847, relative: 100 },
  { element: "Ca", nm: 422.673, relative: 75 },
  { element: "Ca", nm: 612.222, relative: 30 },
  { element: "Ca", nm: 616.217, relative: 25 },
  { element: "Fe", nm: 404.582, relative: 45 },
  { element: "Fe", nm: 427.176, relative: 55 },
  { element: "Fe", nm: 438.354, relative: 100 },
  { element: "Fe", nm: 495.76, relative: 35 },
  { element: "Fe", nm: 526.955, relative: 80 },
  { element: "Fe", nm: 532.804, relative: 50 },
];

export function demoLinesFor(element: string): DemoLine[] {
  return demoLines.filter((line) => line.element === element);
}
