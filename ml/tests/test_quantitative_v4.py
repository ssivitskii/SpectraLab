from __future__ import annotations

from dataclasses import replace

import numpy as np
import pytest
from spectralab_ml.evaluation.chemcam_assay_v4 import LINE_SPECIES, PLS_SPECIES, write_npz
from spectralab_ml.models.quantitative import (
    PLS_FILE,
    QuantitativeAssayRegressor,
    SpeciesCalibrationData,
    assess_pls,
    clipped_warning,
    load_pls_calibrations,
)


@pytest.fixture(scope="module")
def shipped():
    calibrations, _ = load_pls_calibrations(PLS_FILE)
    return calibrations


def chemcam_like(axis: np.ndarray, base: np.ndarray, seed: int = 0) -> np.ndarray:
    """A typical development spectrum: the PLS centre plus small noise."""
    rng = np.random.default_rng(seed)
    return np.clip(base, 0, None) * (1 + 0.01 * rng.normal(size=len(axis)))


def test_default_model_is_v4_with_pls_for_three_oxides(shipped):
    model = QuantitativeAssayRegressor()
    assert model.model_version == "4"
    assert model.pls_sha256 is not None
    assert {sp for sp, c in model.calibrations.items() if c.representation == "norm3"} == set(
        PLS_SPECIES
    )
    assert all(model.calibrations[sp].representation == "lines" for sp in LINE_SPECIES)


def test_line_oxides_are_unchanged_from_v3(shipped):
    axis = shipped["SiO2"].axis
    flux = chemcam_like(axis, shipped["SiO2"].mean_features)
    old = QuantitativeAssayRegressor(pls_file=None).predict(axis, flux, targets=list(LINE_SPECIES))
    new = QuantitativeAssayRegressor().predict(axis, flux, targets=list(LINE_SPECIES))
    assert old.predictions == new.predictions


def test_typical_spectrum_gets_an_estimate_inside_its_interval(shipped):
    axis = shipped["MgO"].axis
    flux = chemcam_like(axis, shipped["MgO"].mean_features, seed=1)
    prediction = QuantitativeAssayRegressor().predict(axis, flux, targets=["MgO"]).predictions[0]
    assert prediction.status in {"in_domain", "near_boundary"}
    assert prediction.lower_wt_percent <= prediction.value_wt_percent <= prediction.upper_wt_percent


def test_pls_needs_the_whole_chemcam_range(shipped):
    axis = shipped["SiO2"].axis
    flux = chemcam_like(axis, shipped["SiO2"].mean_features)
    keep = (axis > 300) & (axis < 800)
    report = QuantitativeAssayRegressor().predict(axis[keep], flux[keep], targets=list(PLS_SPECIES))
    assert all(p.status == "not_covered" and p.value_wt_percent is None for p in report.predictions)


def test_flat_spectrum_without_lines_is_no_signal(shipped):
    axis = shipped["SiO2"].axis
    report = QuantitativeAssayRegressor().predict(axis, np.ones_like(axis), targets=["SiO2"])
    assert report.predictions[0].status == "no_signal"


def test_unfamiliar_spectrum_is_out_of_domain(shipped):
    axis = shipped["Al2O3"].axis
    rng = np.random.default_rng(3)
    flux = chemcam_like(axis, shipped["Al2O3"].mean_features) + rng.exponential(0.05, len(axis))
    prediction = QuantitativeAssayRegressor().predict(axis, flux, targets=["Al2O3"]).predictions[0]
    assert prediction.status == "out_of_domain"
    assert prediction.value_wt_percent is None


def toy_calibration() -> SpeciesCalibrationData:
    return SpeciesCalibrationData(
        indices=[],
        coef=np.array([10.0, 0.0]),
        intercept=0.0,
        conformal_residuals=np.array([0.5, 1.0]),
        mean_features=np.zeros(2),
        inv_cov=np.array([[1.0]]),
        h_star=1.0,
        representation="norm3",
        axis=np.array([1.0, 2.0]),
        rotations=np.array([[1.0], [0.0]]),
        loadings=np.array([[1.0], [0.0]]),
        q_star=1.0,
    )


@pytest.mark.parametrize(
    ("x", "status"),
    [
        ([0.5, 0.0], "in_domain"),
        ([1.2, 0.0], "near_boundary"),
        ([2.0, 0.0], "out_of_domain"),
        ([0.1, 1.5], "out_of_domain"),
        ([np.nan, 0.0], "not_covered"),
    ],
)
def test_assess_pls_statuses(x, status):
    assert assess_pls(toy_calibration(), np.array(x), np.array([1.0])).status == status


def test_assess_pls_requires_a_positive_line():
    assert (
        assess_pls(toy_calibration(), np.array([0.5, 0.0]), np.array([0.0])).status == "no_signal"
    )


def test_write_npz_is_byte_reproducible_and_loads(tmp_path):
    arrays = {"axis": np.arange(3.0), "species": np.array(["SiO2"]), "SiO2/coef": np.ones(3)}
    write_npz(tmp_path / "a.npz", arrays)
    write_npz(tmp_path / "b.npz", arrays)
    assert (tmp_path / "a.npz").read_bytes() == (tmp_path / "b.npz").read_bytes()
    with np.load(tmp_path / "a.npz", allow_pickle=False) as archive:
        assert archive["species"].tolist() == ["SiO2"]
        assert archive["SiO2/coef"].tolist() == [1.0, 1.0, 1.0]


def test_unmeasured_line_windows_are_not_covered_even_on_a_full_range_grid(shipped):
    # A coarse 0.5 nm grid spans the whole range but cannot resolve any line window.
    wave = np.arange(235.0, 910.0, 0.5)
    report = QuantitativeAssayRegressor().predict(
        wave, np.ones_like(wave), targets=list(PLS_SPECIES)
    )
    assert all(p.status == "not_covered" for p in report.predictions)


def test_assess_pls_without_any_measured_line_is_not_covered():
    assert (
        assess_pls(toy_calibration(), np.array([0.5, 0.0]), np.array([np.nan])).status
        == "not_covered"
    )


def test_negative_pls_estimate_is_shown_as_zero_with_a_warning():
    assessment = assess_pls(toy_calibration(), np.array([-0.05, 0.0]), np.array([1.0]))
    assert assessment.status == "in_domain"
    assert assessment.value == 0.0
    assert assessment.raw_value == pytest.approx(-0.5)
    assert "отрицательную оценку (-0.50" in clipped_warning(assessment.raw_value, "Si")
    assert clipped_warning(0.3, "Si") is None


def test_negative_line_estimate_is_shown_as_zero_with_a_warning(shipped):
    axis = shipped["SiO2"].axis
    flux = chemcam_like(axis, shipped["SiO2"].mean_features)
    model = QuantitativeAssayRegressor()
    cal = model.calibrations["FeOT"]
    # A zero metric keeps the toy spectrum inside the domain; only the estimate is moved.
    model.calibrations["FeOT"] = replace(cal, inv_cov=np.zeros_like(cal.inv_cov))
    reported = model.predict(axis, flux, targets=["FeOT"]).predictions[0]
    assert reported.status == "in_domain"
    assert reported.warning is None
    model.calibrations["FeOT"] = replace(
        model.calibrations["FeOT"], intercept=cal.intercept - reported.value_wt_percent - 5
    )
    clipped = model.predict(axis, flux, targets=["FeOT"]).predictions[0]
    assert clipped.status == "in_domain"
    assert clipped.value_wt_percent == 0.0
    assert "не означает отсутствия Fe" in clipped.warning
