import type { CSSProperties } from "react";
import { demoLines } from "../lib/demoLines";
import { wavelengthToCss } from "../lib/spectralColor";

const START = 350;
const END = 800;
const sorted = [...demoLines].sort((a, b) => a.nm - b.nm);

/** Decorative mini emission spectrum for empty states; ignites once from blue to red. */
export function EmissionGlyph() {
  return (
    <svg className="emission-glyph" viewBox="0 0 48 32" aria-hidden="true" focusable="false">
      <line className="emission-glyph-base" x1="2" x2="46" y1="28.5" y2="28.5" />
      {sorted.map((line, index) => {
        const x = 3 + ((line.nm - START) / (END - START)) * 42;
        const height = 4 + (line.relative / 100) * 20;
        return <rect key={`${line.element}-${line.nm}`} x={x - 0.45} y={28 - height} width="0.9" height={height} rx="0.45"
          fill={wavelengthToCss(line.nm)} style={{ animationDelay: `${120 + index * 28}ms` } as CSSProperties} />;
      })}
    </svg>
  );
}
