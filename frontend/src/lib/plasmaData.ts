import { buildRelief, reliefHeight, type ReliefShot } from "./shotRelief";
import { wavelengthToRgb } from "./spectralColor";

/** What the particles of the 3D flight are made of: the certified composition and the 50 measured shots of SaA1. */

const OXIDES: Record<string, { mass: number; cation: string; cations: number; oxygen: number }> = {
  SiO2: { mass: 60.084, cation: "Si", cations: 1, oxygen: 2 },
  Al2O3: { mass: 101.961, cation: "Al", cations: 2, oxygen: 3 },
  FeOT: { mass: 71.844, cation: "Fe", cations: 1, oxygen: 1 },
  MgO: { mass: 40.304, cation: "Mg", cations: 1, oxygen: 1 },
  CaO: { mass: 56.077, cation: "Ca", cations: 1, oxygen: 1 },
  TiO2: { mass: 79.866, cation: "Ti", cations: 1, oxygen: 2 },
};

/** Atomic colours; Fe, Mg and Ca keep the colours they have everywhere else. */
export const atomColors: Record<string, string> = {
  O: "#5f86b8", Si: "#d9c9a3", Al: "#b7c0cc", Fe: "#97d9bb", Mg: "#85dfe4", Ca: "#f2a5a5", Ti: "#c9a2ea",
};

/** Share of atoms from oxide weight percents; whatever the certificate leaves out is not counted. */
export function atomShares(oxides: Record<string, number>): { element: string; share: number }[] {
  const moles = new Map<string, number>();
  const add = (element: string, value: number) => moles.set(element, (moles.get(element) ?? 0) + value);
  for (const [oxide, percent] of Object.entries(oxides)) {
    const { mass, cation, cations, oxygen } = OXIDES[oxide];
    add(cation, (percent / mass) * cations);
    add("O", (percent / mass) * oxygen);
  }
  const total = [...moles.values()].reduce((sum, value) => sum + value, 0);
  return [...moles].map(([element, value]) => ({ element, share: value / total })).sort((a, b) => b.share - a.share);
}

/** Size of the spectrum landscape: wavelength to the right, intensity up, the first shot nearest. */
export const LAND = { halfWidth: 2.6, halfDepth: 1.5, base: -0.75, height: 1.75 };

export type PlasmaParticles = {
  count: number;
  /** Place in the sample, place in the spectrum, colours of both, random numbers: per particle. */
  solid: Float32Array;
  target: Float32Array;
  atom: Float32Array;
  light: Float32Array;
  seed: Float32Array;
  x: (nm: number) => number;
  minNm: number;
  maxNm: number;
  /** Height of the last shot at a wavelength, for the labels. */
  top: (nm: number) => number;
};

function randomizer(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);

export function buildPlasma(
  wavelengths: number[], shots: ReliefShot[], oxides: Record<string, number>, approximateCount = 150_000,
): PlasmaParticles | null {
  const relief = buildRelief(wavelengths, shots, 450);
  if (!relief) return null;
  const random = randomizer(42);

  // The sample: a cubic lattice cut to an uneven boulder of radius about one.
  const step = Math.cbrt((4 / 3) * Math.PI / approximateCount);
  const places: number[] = [];
  const reach = Math.ceil(1.2 / step);
  for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) for (let k = -reach; k <= reach; k++) {
    const [x, y, z] = [i * step, j * step, k * step];
    const r = Math.hypot(x, y, z);
    if (r > 1.2) continue;
    const bump = r ? 0.09 * Math.sin((5 * x) / r + 1) * Math.sin((4 * y) / r) + 0.07 * Math.sin((7 * z) / r + (3 * x) / r) : 0;
    if (r <= 1 + bump) places.push(x, y, z);
  }
  const count = places.length / 3;
  // Shuffled, so that drawing only the first part thins everything evenly.
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    for (let c = 0; c < 3; c++) [places[3 * i + c], places[3 * j + c]] = [places[3 * j + c], places[3 * i + c]];
  }

  const { rows, minNm, maxNm, ceiling } = relief;
  const bins = rows[0].nm.length;
  const x = (nm: number) => LAND.halfWidth * ((2 * (nm - minNm)) / (maxNm - minNm) - 1);
  const height = (row: number, bin: number) => reliefHeight(rows[row].value[bin], ceiling, true);
  // Tall lines get more particles, but the floor of every shot stays visible.
  const cumulative = new Float64Array(rows.length * bins);
  let sum = 0;
  rows.forEach((_, row) => { for (let bin = 0; bin < bins; bin++) cumulative[row * bins + bin] = sum += 0.05 + height(row, bin); });
  const pick = (value: number) => {
    let [low, high] = [0, cumulative.length - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (cumulative[middle] < value) low = middle + 1; else high = middle;
    }
    return low;
  };

  const shares = atomShares(oxides);
  const colors = shares.map(({ element }) => rgb(atomColors[element]));
  const particles = {
    solid: Float32Array.from(places), target: new Float32Array(3 * count), atom: new Float32Array(3 * count),
    light: new Float32Array(3 * count), seed: new Float32Array(4 * count),
  };
  for (let i = 0; i < count; i++) {
    let kind = 0;
    for (let left = random() - shares[0].share; left > 0 && kind < shares.length - 1;) left -= shares[++kind].share;
    particles.atom.set(colors[kind], 3 * i);

    const vertex = pick(random() * sum);
    const row = Math.floor(vertex / bins);
    const bin = vertex % bins;
    const next = bin + 1 < bins && !rows[row].gap[bin + 1] ? bin + 1 : bin;
    const along = random();
    const nm = rows[row].nm[bin] + along * (rows[row].nm[next] - rows[row].nm[bin]);
    const crest = height(row, bin) + along * (height(row, next) - height(row, bin));
    // Half of the particles draw the curve itself, the rest fill the area under it.
    const level = random() < 0.5 ? crest : crest * Math.sqrt(random());
    particles.target.set([
      x(nm), LAND.base + LAND.height * level,
      LAND.halfDepth * (1 - (2 * row) / Math.max(1, rows.length - 1)),
    ], 3 * i);
    const glow = 0.3 + 0.7 * level;
    particles.light.set(wavelengthToRgb(nm).map((channel) => (channel / 255) * glow), 3 * i);
    particles.seed.set([random(), random(), random(), random()], 4 * i);
  }
  return {
    ...particles, count, x, minNm, maxNm,
    top: (nm) => {
      const last = rows.length - 1;
      let best = 0;
      for (let bin = 0; bin < bins; bin++) if (Math.abs(rows[last].nm[bin] - nm) < 2) best = Math.max(best, height(last, bin));
      return LAND.base + LAND.height * best;
    },
  };
}
