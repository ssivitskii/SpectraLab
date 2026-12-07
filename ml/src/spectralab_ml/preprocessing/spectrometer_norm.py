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


def norm3(wave: np.ndarray, intensity: np.ndarray) -> np.ndarray:
    """Divide each spectrometer range by its total positive emission (ChemCam-style norm)."""
    result = np.asarray(intensity, float).copy()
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
