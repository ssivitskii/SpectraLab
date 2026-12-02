import { demoLinesFor } from "../lib/demoLines";
import { wavelengthToCss } from "../lib/spectralColor";

const START = 350;
const END = 800;

/** An element's reference lines (demo_fixture) on 350–800 nm, each in its perceived colour. */
export function ElementBarcode({ element }: { element: string }) {
  const lines = demoLinesFor(element);
  if (!lines.length) return null;
  return (
    <svg className="element-barcode" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <rect className="element-barcode-ground" x="0" y="0" width="100" height="10" rx="1" />
      {lines.map((line) => (
        <rect key={line.nm} x={((line.nm - START) / (END - START)) * 100 - 1} y="0" width="2" height="10"
          fill={wavelengthToCss(line.nm)} opacity={0.55 + 0.45 * (line.relative / 100)} />
      ))}
    </svg>
  );
}
