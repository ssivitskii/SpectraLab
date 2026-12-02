/**
 * Approximate perceived colour of monochromatic light (Bruton's piecewise model).
 * Used only for decorative spectral graphics; outside ~380–750 nm the light is
 * invisible, so a dim neutral is returned instead of a hue.
 */
export function wavelengthToRgb(nm: number): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  if (nm >= 380 && nm < 440) { r = -(nm - 440) / 60; b = 1; }
  else if (nm >= 440 && nm < 490) { g = (nm - 440) / 50; b = 1; }
  else if (nm >= 490 && nm < 510) { g = 1; b = -(nm - 510) / 20; }
  else if (nm >= 510 && nm < 580) { r = (nm - 510) / 70; g = 1; }
  else if (nm >= 580 && nm < 645) { r = 1; g = -(nm - 645) / 65; }
  else if (nm >= 645 && nm <= 750) { r = 1; }
  else return [120, 132, 140];

  // Intensity falls off near the limits of human vision.
  const edge = nm < 420 ? 0.35 + 0.65 * (nm - 380) / 40 : nm > 700 ? 0.35 + 0.65 * (750 - nm) / 50 : 1;
  const gamma = 0.8;
  const channel = (value: number) => Math.round(255 * Math.pow(value * edge, gamma));
  return [channel(r), channel(g), channel(b)];
}

export function wavelengthToCss(nm: number, alpha = 1): string {
  const [r, g, b] = wavelengthToRgb(nm);
  return alpha === 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${alpha})`;
}

/** Gradient stops for a visible-spectrum ribbon between two wavelengths. */
export function spectralStops(startNm: number, endNm: number, steps = 24): { offset: number; color: string }[] {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const nm = startNm + ((endNm - startNm) * index) / steps;
    return { offset: index / steps, color: wavelengthToCss(nm) };
  });
}
