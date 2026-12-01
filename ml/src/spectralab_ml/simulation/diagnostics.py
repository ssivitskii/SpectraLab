"""LTE plasma diagnostics: Boltzmann temperature, Stark electron density and McWhirter check."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np

from spectralab_ml.config import repository_root
from spectralab_ml.data.plasma_reference import (
    BOLTZMANN_EV_PER_K,
    PlasmaReference,
)
from spectralab_ml.data.wavelengths import air_to_vacuum

# Speed of light in vacuum (nm/s) and Planck constant (eV*s)
PLANCK_EV_S = 4.135667696e-15
LIGHT_SPEED_NM_S = 2.99792458e17

# Curated reference transitions for Boltzmann plot (vacuum nm, Aki s^-1, Ek eV, Ei eV, gk)
# Chosen for low self-absorption (non-resonant where possible), strong Aki, and broad Ek spread.
CURATED_BOLTZMANN_LINES: dict[str, tuple[tuple[float, float, float, float, float], ...]] = {
    "Fe": (
        (386.101, 9.69e6, 3.21, 0.00, 9.0),
        (344.159, 1.71e7, 3.60, 0.00, 7.0),
        (382.151, 6.67e7, 4.10, 0.86, 9.0),
        (373.593, 9.01e7, 4.18, 0.86, 11.0),
        (375.055, 7.63e7, 4.22, 0.91, 9.0),
        (381.692, 1.12e8, 4.73, 1.48, 7.0),
        (426.167, 3.99e7, 5.31, 2.40, 11.0),
        (495.898, 4.22e7, 5.31, 2.81, 11.0),
        (523.440, 1.94e7, 5.31, 2.94, 11.0),
        (411.971, 4.96e7, 6.58, 3.57, 13.0),
        (376.661, 9.51e7, 6.53, 3.24, 15.0),
        (380.642, 8.60e7, 6.56, 3.30, 11.0),
        (374.453, 6.05e7, 6.88, 3.57, 11.0),
        (368.329, 1.50e8, 6.91, 3.55, 5.0),
        (323.398, 4.19e7, 7.07, 3.24, 15.0),
    ),
    "Ti": (
        (501.567, 6.80e7, 3.28, 0.81, 5.0),
        (453.451, 8.83e7, 3.58, 0.85, 11.0),
        (429.696, 1.30e8, 3.70, 0.81, 1.0),
        (378.712, 1.40e8, 4.17, 0.90, 3.0),
        (445.039, 9.70e7, 4.67, 1.89, 11.0),
        (485.737, 5.20e7, 4.81, 2.26, 15.0),
        (388.399, 1.49e8, 5.23, 2.04, 15.0),
        (321.887, 1.25e8, 5.82, 1.97, 5.0),
        (322.705, 1.56e8, 5.88, 2.04, 13.0),
    ),
    "Mg": (
        (518.505, 5.61e7, 5.11, 2.72, 3.0),
        (517.413, 3.37e7, 5.11, 2.71, 3.0),
        (383.339, 1.21e8, 5.95, 2.71, 5.0),
        (383.938, 1.61e8, 5.95, 2.72, 7.0),
        (309.779, 4.96e7, 6.72, 2.72, 7.0),
        (291.631, 4.09e8, 10.00, 5.75, 5.0),
        (389.134, 1.31e8, 10.35, 7.17, 3.0),
        (281.059, 2.50e8, 10.36, 5.95, 7.0),
        (389.668, 2.35e8, 10.36, 7.18, 7.0),
    ),
    "Ca": (
        (443.621, 6.70e7, 4.68, 1.89, 5.0),
        (445.603, 8.70e7, 4.68, 1.90, 7.0),
        (430.895, 1.99e8, 4.76, 1.89, 1.0),
        (431.986, 7.40e7, 4.77, 1.90, 3.0),
        (430.374, 1.36e8, 4.78, 1.90, 5.0),
        (551.451, 1.10e8, 5.18, 2.93, 1.0),
        (410.969, 9.00e7, 5.73, 2.71, 7.0),
        (300.173, 1.58e8, 6.02, 1.89, 1.0),
        (300.774, 7.50e7, 6.02, 1.90, 5.0),
    ),
}

_PLASMA_REF_CACHE: PlasmaReference | None = None


def get_default_plasma_reference(root: Path | None = None) -> PlasmaReference:
    """Load or return cached NIST Plasma Reference v3."""
    global _PLASMA_REF_CACHE
    if _PLASMA_REF_CACHE is not None:
        return _PLASMA_REF_CACHE
    base = root or repository_root()
    path = base / "data" / "reference" / "nist_plasma_v3" / "plasma_reference.json"
    _PLASMA_REF_CACHE = PlasmaReference.load(path)
    return _PLASMA_REF_CACHE


@dataclass(frozen=True)
class BoltzmannPoint:
    element: str
    ion_stage: int
    wavelength_nm: float
    ek_ev: float
    ei_ev: float
    gk: float
    aki: float
    net_intensity: float
    y_value: float
    residual: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class BoltzmannLineCheck:
    wavelength_nm: float
    status: str
    snr: float | None = None


@dataclass(frozen=True)
class BoltzmannFitResult:
    temperature_k: float | None
    temperature_uncertainty_k: float | None
    r_squared: float
    slope: float
    intercept: float
    slope_stderr: float
    element: str
    ion_stage: int
    points: tuple[BoltzmannPoint, ...]
    confidence_score: float
    status: str
    status_message: str
    line_checks: tuple[BoltzmannLineCheck, ...]
    reasons: tuple[str, ...]

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["points"] = [p.to_dict() for p in self.points]
        return data


@dataclass(frozen=True)
class StarkDensityResult:
    electron_density_cm3: float | None
    line_name: str
    center_wavelength_nm: float
    observed_fwhm_nm: float | None
    instrumental_fwhm_nm: float
    stark_fwhm_nm: float | None
    left_half_max_nm: float | None
    right_half_max_nm: float | None
    snr: float | None
    status: str
    status_message: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class McWhirterResult:
    criterion_satisfied: bool | None
    min_electron_density_cm3: float
    temperature_k: float
    energy_gap_ev: float
    status: str
    notes: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class PlasmaDiagnosticsResult:
    boltzmann: BoltzmannFitResult
    stark: StarkDensityResult
    mcwhirter: McWhirterResult | None
    summary: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return {
            "boltzmann": self.boltzmann.to_dict() if self.boltzmann else None,
            "stark": self.stark.to_dict() if self.stark else None,
            "mcwhirter": self.mcwhirter.to_dict() if self.mcwhirter else None,
            "summary": self.summary,
        }


def measure_line_intensity(
    grid_nm: np.ndarray,
    intensity: np.ndarray,
    target_wl_nm: float,
    *,
    half_width_nm: float = 0.06,
    min_snr: float,
    side_inner_nm: float = 0.10,
    side_outer_nm: float = 0.22,
) -> tuple[BoltzmannLineCheck, float]:
    """Measure a line only when the peak and both background wings are sampled."""
    offset = grid_nm - target_wl_nm
    delta = np.abs(offset)
    peak_mask = delta <= half_width_nm
    if not np.any(peak_mask):
        return BoltzmannLineCheck(target_wl_nm, "no_peak_coverage"), 0.0
    peak_offsets = offset[peak_mask]
    if len(peak_offsets) < 2 or peak_offsets[0] > 0 or peak_offsets[-1] < 0:
        return BoltzmannLineCheck(target_wl_nm, "unresolved_peak"), 0.0
    side_mask = (delta >= side_inner_nm) & (delta <= side_outer_nm)
    if not (np.any(side_mask & (offset < 0)) and np.any(side_mask & (offset > 0))):
        return BoltzmannLineCheck(target_wl_nm, "missing_background"), 0.0
    side_vals = intensity[side_mask]
    baseline = float(np.median(side_vals))
    mad = float(np.median(np.abs(side_vals - baseline)))
    noise = max(mad * 1.4826, 1e-12)

    peak_intensity = float(np.max(intensity[peak_mask]))
    net_peak = max(peak_intensity - baseline, 0.0)
    snr = net_peak / noise

    net_curve = np.maximum(intensity[peak_mask] - baseline, 0.0)
    net_area = float(np.trapezoid(net_curve, grid_nm[peak_mask]))
    if net_area <= 0:
        status = "no_signal"
    elif snr < min_snr:
        status = "low_snr"
    else:
        status = "accepted"
    return BoltzmannLineCheck(target_wl_nm, status, snr), net_area


def compute_boltzmann_fit(
    wavelength_nm: Sequence[float] | np.ndarray,
    intensity: Sequence[float] | np.ndarray,
    *,
    element: str = "Fe",
    ion_stage: int = 1,
    medium: str = "vacuum",
    reference_lines: Sequence[tuple[float, float, float, float, float]] | None = None,
    min_points: int = 4,
    min_snr: float = 3.0,
    half_width_nm: float = 0.06,
) -> BoltzmannFitResult:
    """Compute Boltzmann temperature regression Te from atomic emission lines.

    Equation:
        ln( (I_ki * lambda_ki) / (g_k * A_ki) ) = - E_k / (k_B * T_e) + C
    where E_k is in eV, k_B = 8.617333262e-5 eV/K.
    """
    wave = np.asarray(wavelength_nm, dtype=float)
    flux = np.asarray(intensity, dtype=float)

    if medium.lower() == "air":
        wave = air_to_vacuum(wave)

    lines = reference_lines or CURATED_BOLTZMANN_LINES.get(element)
    checks: list[BoltzmannLineCheck] = []
    raw_points: list[dict[str, Any]] = []
    for wl, aki, ek, ei, gk in lines or ():
        check, net_area = measure_line_intensity(
            wave, flux, wl, half_width_nm=half_width_nm, min_snr=min_snr
        )
        checks.append(check)
        if check.status == "accepted":
            y = float(math.log((net_area * wl) / (gk * aki)))
            raw_points.append(
                {
                    "wl": wl,
                    "aki": aki,
                    "ek": ek,
                    "ei": ei,
                    "gk": gk,
                    "net_area": net_area,
                    "y": y,
                }
            )

    if len(raw_points) < min_points:
        return BoltzmannFitResult(
            temperature_k=None,
            temperature_uncertainty_k=None,
            r_squared=0.0,
            slope=0.0,
            intercept=0.0,
            slope_stderr=0.0,
            element=element,
            ion_stage=ion_stage,
            points=(),
            confidence_score=0.0,
            status="insufficient_lines",
            status_message=(
                f"Пригодных линий {element}: {len(raw_points)} из {len(checks)}. "
                f"Для оценки требуется {min_points}."
            ),
            line_checks=tuple(checks),
            reasons=("insufficient_lines",),
        )

    x_arr = np.array([p["ek"] for p in raw_points])
    y_arr = np.array([p["y"] for p in raw_points])

    ek_spread = float(np.max(x_arr) - np.min(x_arr))
    if ek_spread < 0.6:
        return BoltzmannFitResult(
            temperature_k=None,
            temperature_uncertainty_k=None,
            r_squared=0.0,
            slope=0.0,
            intercept=0.0,
            slope_stderr=0.0,
            element=element,
            ion_stage=ion_stage,
            points=(),
            confidence_score=0.0,
            status="weak_fit",
            status_message=(
                f"Разброс энергий верхних уровней {ek_spread:.2f} эВ меньше требуемых 0,60 эВ."
            ),
            line_checks=tuple(checks),
            reasons=("narrow_energy_span",),
        )

    # Linear regression: y = m * x + c
    poly, cov = np.polyfit(x_arr, y_arr, 1, cov=True)
    m, c = float(poly[0]), float(poly[1])
    slope_var = float(cov[0, 0])
    slope_stderr = math.sqrt(max(slope_var, 0.0))

    residuals = y_arr - (m * x_arr + c)
    ss_res = float(np.sum(residuals**2))
    ss_tot = float(np.sum((y_arr - np.mean(y_arr)) ** 2))
    r_squared = float(1.0 - (ss_res / ss_tot)) if ss_tot > 0 else 0.0

    points = tuple(
        BoltzmannPoint(
            element=element,
            ion_stage=ion_stage,
            wavelength_nm=p["wl"],
            ek_ev=p["ek"],
            ei_ev=p["ei"],
            gk=p["gk"],
            aki=p["aki"],
            net_intensity=p["net_area"],
            y_value=p["y"],
            residual=float(res),
        )
        for p, res in zip(raw_points, residuals, strict=False)
    )

    if m >= 0:
        return BoltzmannFitResult(
            temperature_k=None,
            temperature_uncertainty_k=None,
            r_squared=max(r_squared, 0.0),
            slope=m,
            intercept=c,
            slope_stderr=slope_stderr,
            element=element,
            ion_stage=ion_stage,
            points=points,
            confidence_score=0.0,
            status="unphysical_slope",
            status_message=f"Наклон прямой {m:.4f} не позволяет оценить положительную температуру.",
            line_checks=tuple(checks),
            reasons=("nonnegative_slope",),
        )

    t_est = float(-1.0 / (BOLTZMANN_EV_PER_K * m))
    t_unc = float(t_est * (slope_stderr / abs(m))) if abs(m) > 0 else 0.0

    # Composite confidence score [0.0, 1.0]
    r2_clamped = max(r_squared, 0.0)
    n_factor = min(len(points) / 10.0, 1.0)
    spread_factor = min(ek_spread / 2.5, 1.0)
    t_factor = 1.0 if 3500 <= t_est <= 35000 else 0.3
    score_raw = r2_clamped * 0.5 + n_factor * 0.2 + spread_factor * 0.3
    confidence = float(np.clip(score_raw, 0.0, 1.0) * t_factor)

    reasons = []
    messages = []
    if r_squared < 0.70:
        reasons.append("low_r_squared")
        messages.append(f"R² = {r_squared:.3f} ниже порога 0,70")
    if not 3000 <= t_est <= 40000:
        reasons.append("temperature_out_of_range")
        messages.append("результат регрессии вне диапазона 3000–40000 K")
    status = "weak_fit" if reasons else "valid"
    msg = (
        ". ".join(messages) if reasons else f"Пригодных линий {len(points)}, R² = {r_squared:.3f}."
    )

    return BoltzmannFitResult(
        temperature_k=None if reasons else t_est,
        temperature_uncertainty_k=None if reasons else t_unc,
        r_squared=max(r_squared, 0.0),
        slope=m,
        intercept=c,
        slope_stderr=slope_stderr,
        element=element,
        ion_stage=ion_stage,
        points=points,
        confidence_score=confidence,
        status=status,
        status_message=msg,
        line_checks=tuple(checks),
        reasons=tuple(reasons),
    )


def compute_stark_density(
    wavelength_nm: Sequence[float] | np.ndarray,
    intensity: Sequence[float] | np.ndarray,
    *,
    instrumental_fwhm_nm: float = 0.10,
    medium: str = "vacuum",
) -> StarkDensityResult:
    """Estimate electron density n_e from Stark broadening of H-alpha.

    Supports 656.46 nm (vacuum) or 656.28 nm (air).
    Voigt deconvolution:
        FWHM_obs^2 ~ FWHM_Stark * FWHM_obs + FWHM_inst^2
        FWHM_Stark ~ (FWHM_obs^2 - FWHM_inst^2) / FWHM_obs
    Stark scaling:
        n_e = 10^17 * (FWHM_Stark / 1.0 nm)^1.5 cm^-3
    """
    wave = np.asarray(wavelength_nm, dtype=float)
    flux = np.asarray(intensity, dtype=float)

    if (
        wave.ndim != 1
        or wave.shape != flux.shape
        or wave.size < 2
        or not np.isfinite(wave).all()
        or not np.isfinite(flux).all()
        or not np.all(np.diff(wave) > 0)
    ):
        raise ValueError("Expected finite intensities and an increasing wavelength axis")
    if medium.lower() not in {"air", "vacuum"} or not (
        math.isfinite(instrumental_fwhm_nm) and instrumental_fwhm_nm > 0
    ):
        raise ValueError("Invalid wavelength medium or instrumental FWHM")
    if medium.lower() == "air":
        wave = air_to_vacuum(wave)

    center = 656.46
    peak_wl = center
    snr = observed = left_wl = right_wl = None

    def result(status: str, message: str, stark_width: float | None = None) -> StarkDensityResult:
        return StarkDensityResult(
            electron_density_cm3=1e17 * stark_width**1.5 if stark_width is not None else None,
            line_name="H-alpha",
            center_wavelength_nm=peak_wl,
            observed_fwhm_nm=observed,
            instrumental_fwhm_nm=instrumental_fwhm_nm,
            stark_fwhm_nm=stark_width,
            left_half_max_nm=left_wl,
            right_half_max_nm=right_wl,
            snr=snr,
            status=status,
            status_message=message,
        )

    # Use only the contiguous detector segment containing the nominal line center.
    local = np.abs(wave - center) <= 4.0
    wave, flux = wave[local], flux[local]
    if len(wave) < 2 or not wave[0] < center < wave[-1]:
        return result("not_in_range", "Нет покрытия линии Hα с обеих сторон.")
    steps = np.diff(wave)
    cuts = np.flatnonzero(steps > 3.0 * np.median(steps)) + 1
    for segment in np.split(np.arange(len(wave)), cuts):
        if wave[segment[0]] <= center <= wave[segment[-1]]:
            wave, flux = wave[segment], flux[segment]
            break
    else:
        return result("gap_in_profile", "Центр линии Hα попал в разрыв шкалы.")

    left_bg, right_bg = wave <= center - 2.0, wave >= center + 2.0
    if min(np.sum(left_bg), np.sum(right_bg)) < 2:
        return result("missing_background", "Недостаточно отсчётов фона с обеих сторон Hα.")
    bg_wave = [np.median(wave[left_bg]), np.median(wave[right_bg])]
    bg_flux = [np.median(flux[left_bg]), np.median(flux[right_bg])]
    slope = (bg_flux[1] - bg_flux[0]) / (bg_wave[1] - bg_wave[0])
    profile = flux - (bg_flux[0] + slope * (wave - bg_wave[0]))
    background = profile[left_bg | right_bg]
    noise = max(float(np.median(np.abs(background - np.median(background)))) * 1.4826, 1e-12)

    core = np.flatnonzero(np.abs(wave - center) <= 0.45)
    if len(core) < 2 or wave[core[0]] > center or wave[core[-1]] < center:
        return result("undersampled", "Ядро Hα недостаточно покрыто отсчётами.")
    peak = int(core[np.argmax(profile[core])])
    peak_wl = float(wave[peak])
    height = float(profile[peak])
    snr = max(height, 0.0) / noise
    if snr < 2.5:
        return result("below_detection_limit", "Сигнал Hα ниже порога SNR 2,5.")
    if max(profile[peak - 1], profile[peak + 1]) > height:
        return result("peak_not_isolated", "Сигнал продолжает расти за краем окна Hα.")

    half = height / 2
    left = np.flatnonzero((wave < peak_wl) & (profile <= half) & (wave >= center - 2))
    right = np.flatnonzero((wave > peak_wl) & (profile <= half) & (wave <= center + 2))
    if not len(left) or not len(right):
        return result("no_half_maximum", "Полувысота не достигнута с обеих сторон до окон фона.")
    lo, hi = int(left[-1]), int(right[0])
    if np.max(profile[lo : hi + 1]) > height:
        return result("peak_not_isolated", "Более высокий максимум перекрывает Hα на полувысоте.")

    def crossing(outside: int, inside: int) -> float:
        fraction = (half - profile[outside]) / (profile[inside] - profile[outside])
        return float(wave[outside] + fraction * (wave[inside] - wave[outside]))

    left_cross, right_cross = crossing(lo, lo + 1), crossing(hi, hi - 1)
    width = right_cross - left_cross
    rounding_nm = 4 * np.spacing(center)
    if width + rounding_nm < 2 * np.max(np.diff(wave[lo : hi + 1])):
        return result("undersampled", "На ширину Hα приходится меньше двух шагов измерения.")
    observed, left_wl, right_wl = width, left_cross, right_cross
    if observed <= instrumental_fwhm_nm + rounding_nm:
        return result("unresolved_instrument", "Ширина Hα не превосходит аппаратную ширину.")

    stark_width = (observed**2 - instrumental_fwhm_nm**2) / observed
    return result("detected", "Обе границы Hα на полувысоте измерены.", stark_width)


def check_mcwhirter_criterion(
    temperature_k: float,
    electron_density_cm3: float | None = None,
    *,
    energy_gap_ev: float = 2.5,
) -> McWhirterResult:
    """Evaluate McWhirter criterion for LTE condition.

    Condition:
        n_e >= 1.6e12 * T_e^0.5 * (Delta E)^3  [cm^-3]
    """
    if temperature_k <= 0 or not math.isfinite(temperature_k):
        return McWhirterResult(
            criterion_satisfied=None,
            min_electron_density_cm3=0.0,
            temperature_k=0.0,
            energy_gap_ev=energy_gap_ev,
            status="invalid_temperature",
            notes="Requires valid plasma temperature Te > 0 K",
        )

    min_ne = float(1.6e12 * math.sqrt(temperature_k) * (energy_gap_ev**3))

    if electron_density_cm3 is None or electron_density_cm3 <= 0:
        return McWhirterResult(
            criterion_satisfied=None,
            min_electron_density_cm3=min_ne,
            temperature_k=temperature_k,
            energy_gap_ev=energy_gap_ev,
            status="unverified",
            notes=(
                f"LTE requires n_e >= {min_ne:.2e} cm^-3 (ΔE = {energy_gap_ev:.1f} eV); "
                "electron density is not measured"
            ),
        )

    satisfied = bool(electron_density_cm3 >= min_ne)
    status = "satisfied" if satisfied else "not_satisfied"
    notes = (
        f"McWhirter criterion satisfied: measured n_e ({electron_density_cm3:.2e} cm^-3) >= "
        f"threshold ({min_ne:.2e} cm^-3)"
        if satisfied
        else f"LTE borderline or violated: measured n_e ({electron_density_cm3:.2e} cm^-3) < "
        f"threshold ({min_ne:.2e} cm^-3)"
    )

    return McWhirterResult(
        criterion_satisfied=satisfied,
        min_electron_density_cm3=min_ne,
        temperature_k=temperature_k,
        energy_gap_ev=energy_gap_ev,
        status=status,
        notes=notes,
    )


def analyze_plasma_diagnostics(
    wavelength_nm: Sequence[float] | np.ndarray,
    intensity: Sequence[float] | np.ndarray,
    *,
    element: str = "auto",
    instrumental_fwhm_nm: float = 0.10,
    medium: str = "vacuum",
    energy_gap_ev: float = 2.5,
) -> PlasmaDiagnosticsResult:
    """Perform full LTE plasma diagnostics (Boltzmann plot, Stark density, McWhirter criterion)."""
    wave = np.asarray(wavelength_nm, dtype=float)
    flux = np.asarray(intensity, dtype=float)

    if medium.lower() == "air":
        wave = air_to_vacuum(wave)

    if element == "auto":
        fits = [compute_boltzmann_fit(wave, flux, element=el) for el in ("Fe", "Ti", "Mg", "Ca")]
        boltzmann = max(
            (fit for fit in fits if fit.status == "valid"),
            key=lambda fit: fit.confidence_score,
            default=fits[0],
        )
    else:
        boltzmann = compute_boltzmann_fit(wave, flux, element=element)

    stark = compute_stark_density(
        wave, flux, instrumental_fwhm_nm=instrumental_fwhm_nm, medium="vacuum"
    )

    t_val = boltzmann.temperature_k
    ne_val = stark.electron_density_cm3 if (stark and stark.status == "detected") else None

    mcwhirter = (
        check_mcwhirter_criterion(t_val, ne_val, energy_gap_ev=energy_gap_ev)
        if t_val is not None
        else None
    )

    summary = {
        "temperature_k": t_val,
        "temperature_uncertainty_k": boltzmann.temperature_uncertainty_k,
        "electron_density_cm3": ne_val,
        "element": boltzmann.element,
        "boltzmann_r_squared": boltzmann.r_squared if boltzmann.points else None,
        "boltzmann_points_count": sum(x.status == "accepted" for x in boltzmann.line_checks),
        "lte_valid": mcwhirter.criterion_satisfied if mcwhirter else None,
        "diagnostics_ready": t_val is not None,
        "temperature_message": boltzmann.status_message,
        "temperature_reasons": boltzmann.reasons,
        "line_checks": [asdict(check) for check in boltzmann.line_checks],
    }

    return PlasmaDiagnosticsResult(
        boltzmann=boltzmann,
        stark=stark,
        mcwhirter=mcwhirter,
        summary=summary,
    )
