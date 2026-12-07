"""Per-spectrometer normalisation for multi-range LIBS instruments such as ChemCam."""

from __future__ import annotations

from itertools import pairwise

import numpy as np


def segments(wave: np.ndarray, gap_factor: float = 5.0) -> list[slice]:
    """Contiguous spectrometer ranges, split where the step exceeds gap_factor x median."""
    steps = np.diff(wave)
    if not len(steps):
        return [slice(0, len(wave))]
    cuts = np.flatnonzero(steps > gap_factor * np.median(steps)) + 1
    bounds = [0, *cuts.tolist(), len(wave)]
    return [slice(a, b) for a, b in pairwise(bounds)]


# The first two UV pixels of ChemCam CCS spectra (240.811 and 240.865 nm) are a detector-edge
# artifact: in all 127 development spectra the first is 71-6700x the 99.5th percentile of its
# range (46-97% of the range total) and the second follows it (log correlation 0.97), whatever
# the composition. Bounds sit between samples so neighbouring real pixels are kept.
CHEMCAM_EDGE_ARTIFACT_NM: tuple[tuple[float, float], ...] = ((240.80, 240.89),)


def excluded(wave: np.ndarray, bands: tuple[tuple[float, float], ...]) -> np.ndarray:
    """Boolean mask of samples inside any of the excluded wavelength bands."""
    mask = np.zeros(len(wave), bool)
    for low, high in bands:
        mask |= (wave >= low) & (wave <= high)
    return mask


def norm3(
    wave: np.ndarray,
    intensity: np.ndarray,
    exclude: tuple[tuple[float, float], ...] = (),
) -> np.ndarray:
    """Divide each spectrometer range by its total positive emission (ChemCam-style norm).

    Samples inside ``exclude`` bands are zeroed and left out of the range totals.
    """
    result = np.asarray(intensity, float).copy()
    result[excluded(np.asarray(wave, float), exclude)] = 0.0
    for part in segments(wave):
        total = np.clip(result[part], 0, None).sum()
        result[part] = result[part] / total if total > 0 else 0.0
    return result


def resample(reference: np.ndarray, wave: np.ndarray, intensity: np.ndarray) -> np.ndarray:
    """Interpolate onto the reference axis inside each own segment; never bridge gaps."""
    out = np.full(len(reference), np.nan)
    for part in segments(wave):
        w, y = wave[part], intensity[part]
        inside = (reference >= w[0]) & (reference <= w[-1])
        out[inside] = np.interp(reference[inside], w, y)
    return out
