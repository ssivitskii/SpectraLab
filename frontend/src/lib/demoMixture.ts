import type { GenerateInput } from "../api/client";

/** The example of the start screen; the talk uses the same one, so the static site already has the answers. */
export const demoMixture: GenerateInput = {
  elements: ["Fe", "H", "Na"],
  component_weights: [1, 0.8, 0.5],
  seed: 42,
  instrumental_fwhm_nm: 0.5,
  sampling_step_nm: 0.05,
  profile: "gaussian",
  lorentzian_fwhm_nm: 0,
  ion_stage: 1,
  noise_model: "gaussian",
  snr_db: 20,
  photon_scale: 1000,
  read_noise_std: 0,
  background_level: 0,
  background_slope: 0,
  response_slope: 0,
  amplitude_variation: 0.08,
  calibration_shift_nm: 0,
};
