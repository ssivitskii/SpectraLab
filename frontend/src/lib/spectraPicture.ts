/** Spectra thinned out for drawing: one byte for a value, 0 where nothing was measured. */
export type SpectraPicture = { range_nm: number[]; columns: number; rows: string };
export type PresentationData = {
  measured: SpectraPicture & { names: string[]; cao: (number | null)[] };
  computed: SpectraPicture & { elements: string[][] };
  example: { name: string; filename: string; measured_on: string; composition: Record<string, number>; file_rows: string[][]; file_row_count: number; range_nm: number[]; curve: string };
  computed_example: { range_nm: number[]; snr_db: number; fwhm_nm: number; weights: Record<string, number>; lines: (string | number)[][]; clean: number[]; noisy: number[] };
  training: { oxide: string; folds: number; truth: number[]; chosen: number; steps: { components: number; rmse_held_out: number; rmse_own: number; held_out: number[] }[] };
};

export const bytes = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

const exponents = ["⁰", "¹", "²", "³", "⁴", "⁵", "⁶", "⁷", "⁸", "⁹"];
/** 7.5460661e+12 of the file is shown as 7,55·10¹². */
export const scientific = (text: string) => {
  const [digits, power] = Number(text).toExponential(2).split("e+");
  return `${digits.replace(".", ",")}·10${[...power].map((digit) => exponents[Number(digit)]).join("")}`;
};
