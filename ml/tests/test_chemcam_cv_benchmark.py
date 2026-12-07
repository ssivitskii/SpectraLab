import numpy as np
import pytest
from spectralab_ml.evaluation import chemcam_cv_benchmark as bench
from spectralab_ml.preprocessing import spectrometer_norm as norm


def three_ranges():
    # ChemCam-like: ~0.1 nm steps with gaps at the UV/VIO and VIO/VNIR boundaries.
    return np.concatenate(
        [np.arange(240, 342.01, 0.1), np.arange(382, 469.01, 0.1), np.arange(474, 906.01, 0.1)]
    )


def test_segments_split_at_spectrometer_gaps():
    wave = three_ranges()
    parts = norm.segments(wave)
    assert [(round(wave[p][0]), round(wave[p][-1])) for p in parts] == [
        (240, 342),
        (382, 469),
        (474, 906),
    ]


def test_norm3_normalises_each_range_separately():
    wave = three_ranges()
    intensity = np.where(wave < 350, 2.0, np.where(wave < 470, 10.0, 0.5))
    normalised = norm.norm3(wave, intensity)
    for part in norm.segments(wave):
        assert normalised[part].sum() == pytest.approx(1.0)


def test_norm3_ignores_the_chemcam_edge_artifact():
    wave = np.concatenate([[240.811, 240.865], np.arange(240.918, 341.0, 0.054), [382.0, 383.0]])
    clean = np.ones_like(wave)
    spiked = clean.copy()
    spiked[:2] = [6e15, 3e12]  # the shape of the real artifact, ~1000x every line
    expected = norm.norm3(wave, clean, norm.CHEMCAM_EDGE_ARTIFACT_NM)
    result = norm.norm3(wave, spiked, norm.CHEMCAM_EDGE_ARTIFACT_NM)
    assert result == pytest.approx(expected)
    assert result[:2].tolist() == [0.0, 0.0]
    assert result[2] == pytest.approx(1 / (len(wave) - 4))  # the next real pixel is kept


def test_resample_never_bridges_a_gap():
    wave = three_ranges()
    reference = np.array([300.0, 360.0, 400.0])  # 360 nm lies in the UV-VIO gap
    out = norm.resample(reference, wave, np.ones_like(wave))
    assert out[0] == 1.0 and np.isnan(out[1]) and out[2] == 1.0


def test_outer_folds_keep_groups_disjoint():
    groups = np.repeat(np.arange(12), 3)
    for fit, test in bench.outer_folds(groups):
        assert not set(groups[fit]) & set(groups[test])


def test_group_bootstrap_is_deterministic_and_brackets_the_estimate():
    groups = np.repeat(np.arange(20), 2)
    values = np.random.default_rng(0).normal(size=40)

    def mean(index):
        return float(values[index].mean())

    first = bench.group_bootstrap(groups, mean, rounds=500)
    assert first == bench.group_bootstrap(groups, mean, rounds=500)
    assert first[0] < values.mean() < first[1]


def test_detection_metrics_count_recall_and_false_positives():
    labels = np.array([1, 1, 1, 0, 0, 0, 0, 1])
    decisions = np.array([1, 1, 0, 1, 0, 0, 0, 1])
    scores = decisions.astype(float)
    groups = np.arange(8)
    result = bench.detection_metrics(labels, decisions, scores, groups)
    assert result["positives"] == 4 and result["negatives"] == 4
    assert result["recall"] == 0.75 and result["false_positive_rate"] == 0.25


LINE = 2500
BAND = slice(2500, 2560)  # several adjacent channels, like a group of element lines


def synthetic_rows(n=60, seed=1):
    """Spectra whose oxide content drives one emission feature; labels follow the frozen rule."""
    rng = np.random.default_rng(seed)
    wave = three_ranges()
    rows = []
    for i in range(n):
        content = float(rng.uniform(0.01, 20))
        spectrum = rng.normal(1.0, 0.02, len(wave))
        spectrum[BAND] += content  # the emission sits in the VNIR range
        label = 0 if content <= 0.1 else 1 if content >= 1 else None
        rows.append(
            {
                "id": f"s{i}",
                "group": i // 2,
                "labels": {"CaO": label},
                "truth": {"CaO": content},
                "wave": wave,
                "aggregate": spectrum,
                "features": norm.norm3(wave, spectrum),
                "lines": {sp: np.array([spectrum[LINE]]) for sp in bench.SPECIES_LINES},
            }
        )
    # Force enough negatives for the detection benchmark.
    for row in rows[:12]:
        row["truth"]["CaO"] = 0.05
        row["labels"]["CaO"] = 0
        row["aggregate"] = row["aggregate"].copy()
        row["aggregate"][BAND] = 1.0 + 0.05
        row["features"] = norm.norm3(wave, row["aggregate"])
        row["lines"] = {sp: np.array([row["aggregate"][LINE]]) for sp in bench.SPECIES_LINES}
    return rows


def test_assay_benchmark_pls_beats_the_median_on_a_learnable_signal():
    results, predictions = bench.assay_benchmark(synthetic_rows())
    cao = results["CaO"]
    assert cao["pls"]["rmse"] < 0.5 * cao["median"]["rmse"]
    assert cao["ridge_lines"]["coverage"] == 1.0
    assert "paired_rmse_pls_minus_ridge" in cao
    assert {p["oxide"] for p in predictions} == {"CaO"}
    assert results["SiO2"] == {"n": 0, "status": "too_few_groups"}
    assert len(cao["pls_components_per_fold"]) == bench.OUTER_FOLDS


def test_detection_benchmark_separates_a_detectable_element():
    results = bench.detection_benchmark(synthetic_rows())
    calcium = results["Ca"]["chemcam_logistic"]
    assert calcium["roc_auc"] > 0.9
    assert "chemcam_logistic" not in results["Na"]
