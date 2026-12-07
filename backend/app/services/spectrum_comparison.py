"""Shape comparison over the shared measured intervals of two stored spectra."""

from __future__ import annotations

import hashlib
from itertools import pairwise
from pathlib import PureWindowsPath
from typing import Any

import numpy as np
from spectralab_ml.data.wavelengths import air_to_vacuum
from spectralab_ml.preprocessing import validate_spectrum_arrays

from app.schemas.api import ComparisonSegment, SpectrumComparison


def _signal(record: dict[str, Any], max_points: int) -> tuple[np.ndarray, np.ndarray]:
    axis = np.asarray(record["wavelength_nm"], dtype=float)
    intensity = np.asarray(record["intensity"], dtype=float)
    validate_spectrum_arrays(axis, intensity, max_points=max_points)
    params = record.get("parameters", {})
    # The original synthetic generator always used the vacuum catalogue in nm.
    legacy_generated = record["origin"] == "generated"
    unit = params.get("units", record.get("units", "nm" if legacy_generated else None))
    medium = params.get(
        "wavelength_medium", record.get("wavelength_medium", "vacuum" if legacy_generated else None)
    )
    if unit != "nm" or medium not in ("air", "vacuum"):
        raise ValueError("Для сравнения нужны шкала воздух или вакуум и длины волн в нм.")
    if medium == "air":
        axis = air_to_vacuum(axis)
    return axis, intensity


# One sample this many times above every other sample is an isolated artifact, not a line
# (the first pixel of ChemCam CCS spectra is 40-2500x the brightest line). The same rule
# keeps it off the chart axis in the UI.
SPIKE_RATIO = 20.0


def _without_isolated_spike(
    axis: np.ndarray, signal: np.ndarray
) -> tuple[np.ndarray, np.ndarray, list[float]]:
    """Drop one sample that towers over all others, so it cannot set the normalisation."""
    if len(signal) < 3:
        return axis, signal, []
    top, second = np.argsort(signal)[-1], np.sort(signal)[-2]
    if not (second > 0 and signal[top] > SPIKE_RATIO * second):
        return axis, signal, []
    keep = np.arange(len(signal)) != top
    return axis[keep], signal[keep], [float(axis[top])]


def _signal_hash(axis: np.ndarray, signal: np.ndarray) -> str:
    digest = hashlib.sha256()
    digest.update(axis.astype("<f8", copy=False).tobytes())
    digest.update(signal.astype("<f8", copy=False).tobytes())
    return digest.hexdigest()


def _label(record: dict[str, Any]) -> str:
    sample_id = record.get("measurement_metadata", {}).get("sample_id")
    if sample_id:
        return sample_id
    filename = record.get("parameters", {}).get("original_filename")
    if filename:
        return PureWindowsPath(filename).name
    return record["spectrum_id"][:12]


# Steps around each interval that define its local sampling; a gap is a step much wider
# than its neighbours. A global median would call a whole coarser spectrometer a gap
# (the ChemCam VNIR range samples ~0.2 nm against a 0.054 nm overall median).
GAP_WINDOW = 51


def _local_median_steps(steps: np.ndarray) -> np.ndarray:
    half = min(GAP_WINDOW, len(steps)) // 2
    padded = np.pad(steps, half, mode="edge")
    windows = np.lib.stride_tricks.sliding_window_view(padded, 2 * half + 1)
    return np.median(windows, axis=1)


def _covered_edges(axis: np.ndarray, grid: np.ndarray) -> np.ndarray:
    steps = np.diff(axis)
    # Every interval of the union grid lies within a single native interval.
    index = np.searchsorted(axis, grid[:-1], side="right") - 1
    inside = (grid[:-1] >= axis[0]) & (grid[1:] <= axis[-1])
    sampled = steps <= 3 * _local_median_steps(steps)
    return inside & sampled[index.clip(0, len(steps) - 1)]


def _normalized(axis: np.ndarray, signal: np.ndarray, grid: np.ndarray) -> tuple[np.ndarray, float]:
    # A convex combination also works when adjacent, opposite intensities
    # are so large that taking their difference would overflow.
    i = np.clip(np.searchsorted(axis, grid, side="right") - 1, 0, len(axis) - 2)
    fraction = (grid - axis[i]) / (axis[i + 1] - axis[i])
    values = (1 - fraction) * signal[i] + fraction * signal[i + 1]
    values = np.where(signal[i] == signal[i + 1], signal[i], values)
    scale = np.max(np.abs(values))
    return (values / scale if scale else values), float(scale)


def _moments(
    left: np.ndarray, right: np.ndarray, weights: np.ndarray
) -> tuple[float | None, float]:
    # The product of two piecewise-linear profiles is quadratic. On an edge
    # its mean is the midpoint product plus the product of increments / 12.
    diff = left - right
    dm = (diff[1:] + diff[:-1]) / 2
    mse = np.dot(weights, dm**2 + np.diff(diff) ** 2 / 12)
    rmse = float(np.sqrt(mse))
    if np.ptp(left) == 0 or np.ptp(right) == 0:
        return None, rmse
    # Remove the DC level before taking midpoints to preserve nearly flat
    # profiles whose variations are on the order of one floating-point step.
    dl, dr = np.diff(left), np.diff(right)
    mid_l = (left[:-1] - left[0]) + dl / 2
    mid_r = (right[:-1] - right[0]) + dr / 2
    centered_l = mid_l - np.dot(weights, mid_l)
    centered_r = mid_r - np.dot(weights, mid_r)
    variance_l = np.dot(weights, centered_l**2 + dl**2 / 12)
    variance_r = np.dot(weights, centered_r**2 + dr**2 / 12)
    covariance = np.dot(weights, centered_l * centered_r + dl * dr / 12)
    denominator = np.sqrt(variance_l) * np.sqrt(variance_r)
    correlation = float(np.clip(covariance / denominator, -1, 1)) if denominator else None
    return correlation, rmse


def _plot_indices(
    grid: np.ndarray,
    profiles: tuple[np.ndarray, ...],
    starts: np.ndarray,
    ends: np.ndarray,
    largest: int,
) -> np.ndarray:
    n = len(grid)
    if n <= 2048:
        return np.arange(n)
    # About 2k display samples. Endpoints of *every* covered band survive,
    # even if a fragmented detector has more than 2k mandatory endpoints.
    chosen = [*starts, *ends]
    for chunk in np.array_split(np.arange(n), 320):
        for profile in profiles:
            values = profile[chunk]
            chosen.extend((chunk[np.argmin(values)], chunk[np.argmax(values)]))
    # Keep detail in the 4 nm inspection window around the maximum residual.
    # Include its neighbours even when that window itself needs decimation.
    first, last = np.searchsorted(grid, [grid[largest] - 2, grid[largest] + 2])
    if first < last:
        chosen.extend(np.linspace(first, last - 1, num=min(256, last - first), dtype=int))
    chosen.extend(range(max(0, largest - 1), min(n, largest + 2)))
    return np.unique(chosen)


def compare_spectra(
    left: dict[str, Any], right: dict[str, Any], *, max_points: int
) -> SpectrumComparison:
    lx_full, ly_full = _signal(left, max_points)
    rx_full, ry_full = _signal(right, max_points)
    lx, ly, left_excluded = _without_isolated_spike(lx_full, ly_full)
    rx, ry, right_excluded = _without_isolated_spike(rx_full, ry_full)
    union = np.union1d(lx, rx)
    edges = _covered_edges(lx, union) & _covered_edges(rx, union)
    if not np.any(edges):
        raise ValueError("У спектров нет общего непрерывного участка для сравнения.")
    keep = np.r_[edges, False] | np.r_[False, edges]
    grid = union[keep]
    # At the last point of every band the edge to its successor has weight 0.
    valid = np.r_[edges, False][keep][:-1]
    widths = np.where(valid, np.diff(grid), 0.0)
    width = float(np.sum(widths))
    a, left_scale = _normalized(lx, ly, grid)
    b, right_scale = _normalized(rx, ry, grid)
    diff = a - b
    correlation, rmse = _moments(a, b, widths / width)
    largest = int(np.argmax(np.abs(diff)))
    band_starts = np.r_[0, np.flatnonzero(~valid) + 1]
    band_ends = np.r_[band_starts[1:] - 1, len(grid) - 1]
    idx = _plot_indices(grid, (a, b, diff), band_starts, band_ends, largest)
    boundaries = np.r_[np.searchsorted(idx, band_starts), len(idx)]
    return SpectrumComparison(
        left_id=left["spectrum_id"],
        right_id=right["spectrum_id"],
        left_label=_label(left),
        right_label=_label(right),
        left_origin=left["origin"],
        right_origin=right["origin"],
        wavelength_medium="vacuum",
        protocol_version="spectral-comparison-v2",
        normalization="max_abs_on_overlap",
        left_signal_sha256=_signal_hash(lx_full, ly_full),
        right_signal_sha256=_signal_hash(rx_full, ry_full),
        left_excluded_nm=left_excluded,
        right_excluded_nm=right_excluded,
        left_normalization_scale=left_scale,
        right_normalization_scale=right_scale,
        overlap_start_nm=grid[0],
        overlap_end_nm=grid[-1],
        covered_width_nm=width,
        compared_points=len(grid),
        correlation=correlation,
        normalized_rmse=rmse,
        max_absolute_difference=abs(diff[largest]),
        max_difference_wavelength_nm=grid[largest],
        wavelength_nm=grid[idx].tolist(),
        left_normalized=a[idx].tolist(),
        right_normalized=b[idx].tolist(),
        difference=diff[idx].tolist(),
        segments=[
            ComparisonSegment(start_index=start, end_exclusive=end)
            for start, end in pairwise(boundaries)
        ],
    )
