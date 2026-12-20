"""Physical self-absorption correction (Cowan-Dieke model) and Calibration-Free LIBS.

Quantifies optical thickness tau_0 from doublets, restores unabsorbed line intensities,
and estimates relative populations of detected neutral species under the optically thin LTE model.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, replace
from typing import Any

import numpy as np
import scipy.optimize

from spectralab_ml.config import repository_root
from spectralab_ml.data.plasma_reference import (
    ATOMIC_MASS_U,
    BOLTZMANN_EV_PER_K,
    PlasmaReference,
)
from spectralab_ml.data.wavelengths import air_to_vacuum
from spectralab_ml.simulation.diagnostics import (
    BoltzmannFitResult,
    get_default_plasma_reference,
    measure_line_intensity,
)


@dataclass(frozen=True)
class DoubletSpec:
    name: str
    element: str
    ion_stage: int
    line1_wl_vac: float
    line1_aki: float
    line1_gk: float
    line2_wl_vac: float
    line2_aki: float
    line2_gk: float

    @property
    def r_theo(self) -> float:
        return float((self.line1_aki * self.line1_gk) / (self.line2_aki * self.line2_gk))


CURATED_DOUBLETS: tuple[DoubletSpec, ...] = (
    DoubletSpec(
        name="Mg II 279.64 / 280.35",
        element="Mg",
        ion_stage=2,
        line1_wl_vac=279.635,
        line1_aki=2.60e8,
        line1_gk=4.0,
        line2_wl_vac=280.353,
        line2_aki=2.57e8,
        line2_gk=2.0,
    ),
    DoubletSpec(
        name="Ca II 393.48 / 396.96",
        element="Ca",
        ion_stage=2,
        line1_wl_vac=393.477,
        line1_aki=1.47e8,
        line1_gk=4.0,
        line2_wl_vac=396.959,
        line2_aki=1.40e8,
        line2_gk=2.0,
    ),
    DoubletSpec(
        name="Na I 589.16 / 589.76",
        element="Na",
        ion_stage=1,
        line1_wl_vac=589.158,
        line1_aki=6.16e7,
        line1_gk=4.0,
        line2_wl_vac=589.756,
        line2_aki=6.14e7,
        line2_gk=2.0,
    ),
)


def cowan_dieke_sa_factor(tau: float) -> float:
    """Compute self-absorption factor SA = (1 - exp(-tau)) / tau."""
    if tau <= 1e-6:
        return 1.0 - 0.5 * tau + (tau * tau) / 6.0
    return float((1.0 - math.exp(-tau)) / tau)


def solve_cowan_dieke_tau(r_obs: float, r_theo: float) -> float | None:
    """Invert the doublet ratio for a finite nonnegative optical depth."""
    if not (math.isfinite(r_obs) and math.isfinite(r_theo) and 1 < r_obs <= r_theo):
        return None
    if r_obs == r_theo:
        return 0.0

    def residual(tau: float) -> float:
        if tau == 0:
            return r_theo - r_obs
        return math.expm1(-tau) / math.expm1(-tau / r_theo) - r_obs

    # At 40 optical depths even the weaker component is saturated in float64.
    return float(scipy.optimize.brentq(residual, 0.0, 40.0 * r_theo))


@dataclass(frozen=True)
class DoubletAbsorptionResult:
    name: str
    element: str
    ion_stage: int
    status: str
    theoretical_ratio: float
    line1_wl_nm: float
    line2_wl_nm: float
    line1_i_obs: float | None
    line2_i_obs: float | None
    observed_ratio: float | None = None
    tau_line1: float | None = None
    tau_line2: float | None = None
    sa_factor_line1: float | None = None
    sa_factor_line2: float | None = None
    line1_i_corrected: float | None = None
    line2_i_corrected: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class SelfAbsorptionReport:
    doublets: tuple[DoubletAbsorptionResult, ...]
    mean_self_absorption_factor: float | None
    summary: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "doublets": [d.to_dict() for d in self.doublets],
            "mean_self_absorption_factor": self.mean_self_absorption_factor,
            "summary": self.summary,
        }


def _extract_net_peak(
    wave: np.ndarray,
    flux: np.ndarray,
    target_wl: float,
    half_width_nm: float = 0.08,
) -> tuple[float | None, bool]:
    offset = wave - target_wl
    peak_window = np.abs(offset) <= half_width_nm
    left = (offset >= -0.30) & (offset <= -0.16)
    right = (offset >= 0.16) & (offset <= 0.30)
    peak_offsets = offset[peak_window]
    if (
        peak_offsets.size < 2
        or peak_offsets.min() > 0
        or peak_offsets.max() < 0
        or not left.any()
        or not right.any()
    ):
        return None, False
    bg = max(float(np.median(flux[left | right])), 1e-9)
    peak = float(np.max(flux[peak_window]))
    return max(peak - bg, 0.0), peak >= 1.25 * bg


def analyze_self_absorption(
    wavelength_nm: np.ndarray,
    intensity: np.ndarray,
    *,
    medium: str = "vacuum",
) -> SelfAbsorptionReport:
    """Analyze all reference spectroscopic doublets and quantify optical depth tau_0 and SA."""
    wave = np.asarray(wavelength_nm, dtype=float)
    flux = np.asarray(intensity, dtype=float)

    if medium.lower() == "air":
        wave = air_to_vacuum(wave)

    results: list[DoubletAbsorptionResult] = []
    sa_factors: list[float] = []

    for d in CURATED_DOUBLETS:
        net1, detected1 = _extract_net_peak(wave, flux, d.line1_wl_vac)
        net2, detected2 = _extract_net_peak(wave, flux, d.line2_wl_vac)
        result = DoubletAbsorptionResult(
            name=d.name,
            element=d.element,
            ion_stage=d.ion_stage,
            status="not_covered",
            theoretical_ratio=d.r_theo,
            line1_wl_nm=d.line1_wl_vac,
            line2_wl_nm=d.line2_wl_vac,
            line1_i_obs=net1,
            line2_i_obs=net2,
        )
        if net1 is not None and net2 is not None:
            result = replace(result, status="not_detected")
            if detected1 and detected2:
                ratio = net1 / net2
                tau = solve_cowan_dieke_tau(ratio, d.r_theo)
                result = replace(result, status="ratio_out_of_model", observed_ratio=ratio)
                if tau is not None:
                    tau2 = tau / d.r_theo
                    sa1 = cowan_dieke_sa_factor(tau)
                    sa2 = cowan_dieke_sa_factor(tau2)
                    sa_factors.append(sa1)
                    result = replace(
                        result,
                        status="absorbed" if tau >= 0.2 else "thin",
                        tau_line1=tau,
                        tau_line2=tau2,
                        sa_factor_line1=sa1,
                        sa_factor_line2=sa2,
                        line1_i_corrected=net1 / sa1,
                        line2_i_corrected=net2 / sa2,
                    )
        results.append(result)

    mean_sa = float(np.mean(sa_factors)) if sa_factors else None
    summary = f"Оптическая толщина определена для {len(sa_factors)} из {len(results)} дублетов."
    if mean_sa is not None:
        summary += f" Среднее пропускание сильной линии составляет {mean_sa:.1%}."

    return SelfAbsorptionReport(
        doublets=tuple(results),
        mean_self_absorption_factor=mean_sa,
        summary=summary,
    )


@dataclass(frozen=True)
class CFLibsElementResult:
    element: str
    atomic_fraction: float
    weight_fraction_wt: float
    intercept_q: float
    lines_used_count: int
    wavelengths_used_nm: tuple[float, ...]
    line_log_scatter: float | None
    uncertainty_wt: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class CFLibsReport:
    temperature_k: float | None
    elements: tuple[CFLibsElementResult, ...]
    normalization_factor_f: float | None
    summary: str
    status: str
    reference_sha256: str | None = None
    temperature_source: str = "provided"
    temperature_element: str | None = None
    temperature_reasons: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {**asdict(self), "elements": [e.to_dict() for e in self.elements]}


def cf_libs_from_fit(
    wavelength_nm: np.ndarray, intensity: np.ndarray, fit: BoltzmannFitResult, *, medium: str
) -> CFLibsReport:
    if fit.temperature_k is None:
        return CFLibsReport(
            temperature_k=None,
            elements=(),
            normalization_factor_f=None,
            status="temperature_unavailable",
            temperature_source="boltzmann",
            temperature_element=fit.element,
            temperature_reasons=fit.reasons,
            summary=f"Для CF-LIBS нет оценки температуры по {fit.element}. {fit.status_message}",
        )
    report = compute_cf_libs_inversion(wavelength_nm, intensity, fit.temperature_k, medium=medium)
    return replace(report, temperature_source="boltzmann", temperature_element=fit.element)


# Selected neutral transitions from the pinned NIST plasma v3 reference.
# Each tuple is (vacuum nm, A_ki in s^-1, upper energy in eV, upper degeneracy).
CF_LIBS_LINES: dict[str, tuple[tuple[float, float, float, float], ...]] = {
    "Fe": (
        (373.59256, 90100000.0, 4.17769679, 11.0),
        (374.69641, 7320000.0, 3.43018998, 3.0),
        (382.15091, 66700000.0, 4.10337372, 9.0),
        (404.69551, 86200000.0, 4.54850612, 9.0),
    ),
    "Mg": (
        (285.2965, 491000000.0, 4.3458029, 3.0),
        (517.4125, 33700000.0, 5.107827, 3.0),
        (518.50478, 56100000.0, 5.107827, 3.0),
    ),
    "Ca": (
        (422.792, 218000000.0, 2.932512, 3.0),
        (443.621, 67000000.0, 4.680635, 5.0),
        (445.603, 87000000.0, 4.681327, 7.0),
    ),
    "Ti": ((429.6957, 130000000.0, 3.6983385, 1.0),),
    "Si": (
        (288.2424, 217000000.0, 5.0823459, 3.0),
        (390.6629, 13300000.0, 5.0823459, 3.0),
    ),
    "Al": (
        (394.51222, 49900000.0, 3.1427212, 2.0),
        (396.26409, 98500000.0, 3.1427212, 2.0),
    ),
    "Na": (
        (589.1583264, 61600000.0, 2.104429202, 4.0),
        (589.7558147, 61400000.0, 2.102297177, 2.0),
    ),
}


def compute_cf_libs_inversion(
    wavelength_nm: np.ndarray,
    intensity: np.ndarray,
    temperature_k: float,
    *,
    medium: str = "vacuum",
    plasma_ref: PlasmaReference | None = None,
) -> CFLibsReport:
    """Perform multi-element calibration-free LIBS inversion using closure sum sum(C_i) = 1.0."""
    wave = np.asarray(wavelength_nm, dtype=float)
    flux = np.asarray(intensity, dtype=float)

    if (
        wave.ndim != 1
        or wave.shape != flux.shape
        or wave.size < 2
        or not np.isfinite(wave).all()
        or not np.isfinite(flux).all()
        or not np.all(np.diff(wave) > 0)
        or medium.lower() not in {"vacuum", "air"}
    ):
        raise ValueError("Expected finite intensities and an increasing air or vacuum axis")
    if medium.lower() == "air":
        wave = air_to_vacuum(wave)

    if plasma_ref is None:
        plasma_ref = get_default_plasma_reference(repository_root())

    if not np.isfinite(temperature_k) or temperature_k <= 0:
        raise ValueError("Positive plasma temperature required")
    temp = temperature_k
    kb_t = BOLTZMANN_EV_PER_K * temp

    elem_estimates: dict[str, list[float]] = {}
    wavelengths_used: dict[str, list[float]] = {}

    for elem, lines in CF_LIBS_LINES.items():
        estimates = []
        for wl_vac, aki, ek, gk in lines:
            check, area = measure_line_intensity(
                wave,
                flux,
                wl_vac,
                half_width_nm=0.08,
                side_inner_nm=0.16,
                side_outer_nm=0.30,
                min_snr=3.0,
            )
            if check.status != "accepted":
                continue
            # Integrated energy radiance times wavelength is proportional to photon count.
            y_i = math.log(area) + math.log(wl_vac / (aki * gk)) + ek / kb_t
            estimates.append(y_i)
            wavelengths_used.setdefault(elem, []).append(wl_vac)

        if estimates:
            try:
                partition = plasma_ref.partition_function(elem, 1, temp)
            except KeyError as exc:
                raise ValueError(f"Missing neutral partition function for {elem}") from exc
            log_partition = math.log(partition)
            elem_estimates[elem] = [y + log_partition for y in estimates]

    if len(elem_estimates) < 2:
        return CFLibsReport(
            temperature_k=temp,
            elements=(),
            normalization_factor_f=None,
            status="insufficient_elements",
            reference_sha256=plasma_ref.metadata.get("content_sha256"),
            summary=(
                "Для сравнения нужны линии хотя бы двух элементов. "
                f"Обнаружены: {', '.join(elem_estimates) or 'нет'}."
            ),
        )

    # Median intercept q_alpha for each element
    q_vals: dict[str, float] = {}
    q_stds: dict[str, float | None] = {}
    for elem, est_list in elem_estimates.items():
        q_vals[elem] = float(np.median(est_list))
        q_stds[elem] = float(np.std(est_list, ddof=1)) if len(est_list) > 1 else None

    # Max shift normalization for numeric stability
    max_q = max(q_vals.values())
    exp_q = {elem: math.exp(q - max_q) for elem, q in q_vals.items()}
    sum_exp = sum(exp_q.values())

    # Atomic / molar fractions C_alpha
    atomic_fractions = {elem: exp_q[elem] / sum_exp for elem in exp_q}

    # Convert to weight percent wt% using atomic mass
    mass_factors = {elem: atomic_fractions[elem] * ATOMIC_MASS_U[elem] for elem in atomic_fractions}
    total_mass_factor = sum(mass_factors.values())
    weight_fractions = {
        elem: float((mass_factors[elem] / total_mass_factor) * 100.0) for elem in mass_factors
    }

    elem_results: list[CFLibsElementResult] = []
    for elem in sorted(q_vals.keys()):
        elem_results.append(
            CFLibsElementResult(
                element=elem,
                atomic_fraction=float(atomic_fractions[elem]),
                weight_fraction_wt=float(weight_fractions[elem]),
                intercept_q=float(q_vals[elem]),
                lines_used_count=len(elem_estimates[elem]),
                wavelengths_used_nm=tuple(wavelengths_used[elem]),
                line_log_scatter=q_stds[elem],
            )
        )

    # Sort by weight percent descending
    elem_results.sort(key=lambda x: x.weight_fraction_wt, reverse=True)

    summary_parts = [f"{e.element}: {e.weight_fraction_wt:.1f} мас.%" for e in elem_results]
    summary = (
        f"Относительные массовые доли среди обнаруженных нейтральных атомов при {temp:.0f} K: "
        + ", ".join(summary_parts)
        + f" (всего элементов: {len(elem_results)})."
    )

    log_f = max_q + math.log(sum_exp)
    return CFLibsReport(
        status="estimated",
        reference_sha256=plasma_ref.metadata.get("content_sha256"),
        temperature_k=temp,
        elements=tuple(elem_results),
        normalization_factor_f=math.exp(log_f) if log_f < math.log(np.finfo(float).max) else None,
        summary=summary,
    )
