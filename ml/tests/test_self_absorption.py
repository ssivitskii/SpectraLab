from __future__ import annotations

import math

import numpy as np
import pytest
from spectralab_ml.simulation.self_absorption import (
    analyze_self_absorption,
    compute_cf_libs_inversion,
    cowan_dieke_sa_factor,
    solve_cowan_dieke_tau,
)


def test_cowan_dieke_math() -> None:
    # tau = 0 => SA = 1.0
    assert abs(cowan_dieke_sa_factor(0.0) - 1.0) < 1e-6
    assert abs(cowan_dieke_sa_factor(1e-7) - 1.0) < 1e-6

    # tau = 1.0 => SA = (1 - exp(-1)) / 1.0 = 0.63212
    sa1 = cowan_dieke_sa_factor(1.0)
    assert abs(sa1 - (1.0 - math.exp(-1.0))) < 1e-4

    # Large tau => SA -> 0
    assert cowan_dieke_sa_factor(20.0) < 0.10


def test_solve_cowan_dieke_tau() -> None:
    r_theo = 2.0
    # If r_obs == r_theo, tau = 0
    assert solve_cowan_dieke_tau(2.0, r_theo) == 0.0
    for ratio in (2.05, 0.48, 1, 0, float("nan")):
        assert solve_cowan_dieke_tau(ratio, r_theo) is None
    assert solve_cowan_dieke_tau(1 + 1e-14, r_theo) > 50

    # If r_obs < r_theo, e.g. r_obs = 1.5, tau > 0
    tau = solve_cowan_dieke_tau(1.5, r_theo)
    assert tau > 0.5

    # Check forward model matches
    sa1 = cowan_dieke_sa_factor(tau)
    sa2 = cowan_dieke_sa_factor(tau / r_theo)
    r_reconstructed = r_theo * (sa1 / sa2)
    assert abs(r_reconstructed - 1.5) < 1e-3


def test_analyze_self_absorption_spectrum() -> None:
    wave = np.linspace(250.0, 650.0, 25000)
    flux = np.full_like(wave, 5.0)

    # Inject Ca II doublet at 393.477 nm and 396.959 nm with self-absorption
    # Theoretical ratio is ~2.10, but observed ratio is set to ~1.40
    flux[np.abs(wave - 393.477) < 0.04] += 28.0  # net ~ 28.0
    flux[np.abs(wave - 396.959) < 0.04] += 20.0  # net ~ 20.0 (ratio ~ 1.40)

    report = analyze_self_absorption(wave, flux, medium="vacuum")

    assert len(report.doublets) >= 3
    ca_res = next(d for d in report.doublets if d.element == "Ca")
    assert ca_res.status in ("absorbed", "thin")
    assert ca_res.observed_ratio > 1.2
    assert ca_res.tau_line1 > 0.0
    assert ca_res.sa_factor_line1 < 1.0
    assert ca_res.line1_i_corrected > ca_res.line1_i_obs

    as_dict = report.to_dict()
    assert "doublets" in as_dict
    assert "mean_self_absorption_factor" in as_dict


def test_self_absorption_preserves_out_of_model_ratio_and_requires_both_backgrounds():
    wave = np.arange(588, 591, 0.01)
    flux = np.ones_like(wave)
    flux[np.abs(wave - 589.158) < 0.03] += 4.8
    flux[np.abs(wave - 589.756) < 0.03] += 10.0
    report = analyze_self_absorption(wave, flux)
    na = next(d for d in report.doublets if d.element == "Na")
    assert na.observed_ratio == pytest.approx(0.48)
    assert na.status == "ratio_out_of_model"
    assert na.line1_i_obs == pytest.approx(4.8)
    assert na.tau_line1 is na.line2_i_corrected is report.mean_self_absorption_factor is None

    keep = (wave < 588.85) | (wave > 589.01)
    na = analyze_self_absorption(wave[keep], flux[keep]).doublets[-1]
    assert na.status == "not_covered"
    assert na.line1_i_obs is na.observed_ratio is None
    assert na.line2_i_obs == pytest.approx(10.0)

    flat = analyze_self_absorption(wave, np.ones_like(wave))
    assert flat.doublets[-1].status == "not_detected"
    assert flat.doublets[-1].line1_i_obs == 0
    assert flat.mean_self_absorption_factor is None


def test_cf_libs_inversion() -> None:
    wave = np.linspace(250.0, 650.0, 25000)
    flux = np.full_like(wave, 2.0)

    # Inject Fe and Mg lines
    flux[np.abs(wave - 373.593) < 0.04] += 50.0  # Fe I
    flux[np.abs(wave - 382.151) < 0.04] += 40.0  # Fe I
    flux[np.abs(wave - 285.296) < 0.04] += 60.0  # Mg I

    report = compute_cf_libs_inversion(wave, flux, temperature_k=9000.0, medium="vacuum")

    assert len(report.elements) >= 2
    elements_found = {e.element for e in report.elements}
    assert "Fe" in elements_found
    assert "Mg" in elements_found

    # Sum of atomic fractions must equal 1.0
    sum_atomic = sum(e.atomic_fraction for e in report.elements)
    assert abs(sum_atomic - 1.0) < 1e-4

    # Sum of weight fractions must equal 100.0%
    sum_weight = sum(e.weight_fraction_wt for e in report.elements)
    assert abs(sum_weight - 100.0) < 1e-3

    as_dict = report.to_dict()
    assert "temperature_k" in as_dict
    assert "elements" in as_dict


def test_cf_recovers_relative_neutral_populations_for_different_line_widths():
    from spectralab_ml.data.plasma_reference import BOLTZMANN_EV_PER_K
    from spectralab_ml.simulation.diagnostics import get_default_plasma_reference
    from spectralab_ml.simulation.self_absorption import CF_LIBS_LINES

    wave = np.arange(280, 400, 0.005)
    flux = np.full_like(wave, 0.5)
    temp = 9000
    for element, fraction, width in (("Mg", 0.25, 0.010), ("Fe", 0.75, 0.020)):
        wl, aki, ek, gk = CF_LIBS_LINES[element][0]
        partition = get_default_plasma_reference().partition_function(element, 1, temp)
        area = fraction * aki * gk / (wl * partition) * np.exp(-ek / (BOLTZMANN_EV_PER_K * temp))
        flux += area / (np.sqrt(np.pi) * width) * np.exp(-(((wave - wl) / width) ** 2))
    report = compute_cf_libs_inversion(wave, flux, temp)
    assert report.status == "estimated"
    assert {e.element: e.atomic_fraction for e in report.elements} == pytest.approx(
        {"Mg": 0.25, "Fe": 0.75}, abs=1e-5
    )
    assert all(e.line_log_scatter is None and e.uncertainty_wt is None for e in report.elements)
    # Remove the left background for Fe, keeping its peak. Mg alone cannot support composition.
    keep = (wave < 373.27) | (wave > 373.44)
    report = compute_cf_libs_inversion(wave[keep], flux[keep], temp)
    assert report.status == "insufficient_elements"
    assert report.elements == () and report.normalization_factor_f is None


def test_cf_line_constants_match_neutral_transitions_in_pinned_reference():
    from spectralab_ml.simulation.diagnostics import get_default_plasma_reference
    from spectralab_ml.simulation.self_absorption import CF_LIBS_LINES

    ref = get_default_plasma_reference()
    for element, lines in CF_LIBS_LINES.items():
        for wl, aki, ek, gk in lines:
            matches = (
                (ref.element == element)
                & (ref.ion_stage == 1)
                & (ref.wavelength_nm == wl)
                & (ref.aki == aki)
                & (ref.ek_ev == ek)
                & (ref.gk == gk)
            )
            assert matches.any(), (element, wl)
