from __future__ import annotations

import csv
import json
from collections import Counter

import pytest
from spectralab_ml.config import repository_root
from spectralab_ml.evaluation.real_pipeline_benchmark import (
    assign_splits,
    connected_groups,
    digest,
    metrics,
)
from spectralab_ml.models.quantitative import CALIBRATION_FILE


def test_group_disjoint_development_evidence():
    root = repository_root()
    results = root / "reports/chemcam_assay_v3"
    summary = json.loads((results / "summary.json").read_bytes())
    inputs = json.loads((results / "manifest.json").read_bytes())["inputs"]
    intake = json.loads((root / "data/reference/chemcam_adaptation_intake.json").read_bytes())
    rows = [
        r for r in intake["records"] if r["role"] == "development" and r["status"] == "downloaded"
    ]
    assert assign_splits(rows) == {r["measurement_id"]: r["split"] for r in inputs}
    assert summary["model_sha256"] == digest(CALIBRATION_FILE)
    for key in ("physical_sample_id", "family_id", "session_id"):
        groups = {s: {r[key] for r in inputs if r["split"] == s} for s in summary["split_counts"]}
        assert sum(map(len, groups.values())) == len(set.union(*groups.values()))
    evaluation = {r["measurement_id"] for r in inputs if r["split"] == "evaluation"}
    with (results / "predictions.csv").open() as stream:
        predictions = list(csv.DictReader(stream))
    assert {r["measurement_id"] for r in predictions} == evaluation
    assert all(
        r["aggregate"] or r["status"] not in {"in_domain", "near_boundary"} for r in predictions
    )

    folds = summary["silica_cross_validation"]["folds"]
    fit_ids = {r["measurement_id"] for r in inputs if r["split"] == "fit"}
    fold_groups = [set(fold["validation_ids"]) for fold in folds]
    assert set.union(*fold_groups) == fit_ids
    assert sum(map(len, fold_groups)) == len(fit_ids)
    for group in connected_groups([r for r in rows if r["measurement_id"] in fit_ids]):
        assert sum(bool(set(group) & held) for held in fold_groups) == 1
    previous = root / "reports/chemcam_assay_development"
    old_summary = json.loads((previous / "summary.json").read_bytes())
    assert summary["split_counts"] == old_summary["split_counts"]
    assert digest(results / "manifest.json") == digest(previous / "manifest.json")
    for oxide, oxide_metrics in summary["oxide_metrics"].items():
        if oxide != "SiO2":
            assert oxide_metrics == old_summary["oxide_metrics"][oxide]
    comparison = summary["silica_development_comparison"]
    with (previous / "predictions.csv").open() as stream:
        baseline = {
            r["measurement_id"]: r["aggregate"]
            for r in csv.DictReader(stream)
            if r["oxide"] == "SiO2"
        }
    for row in comparison["predictions"]:
        value = baseline[row["measurement_id"]]
        assert row["v2"] == (pytest.approx(float(value)) if value else None)
    paired = [r for r in comparison["predictions"] if r["v2"] is not None and r["v3"] is not None]
    for version in ("v2", "v3"):
        assert comparison["paired"][version] == metrics(paired, version)


def test_shot_aggregation_comparison_uses_matched_measurements():
    results = repository_root() / "reports/chemcam_assay_v3"
    report = json.loads((results / "shot_aggregation_comparison.json").read_bytes())
    manifest = json.loads((results / "manifest.json").read_bytes())["inputs"]
    evaluation = {row["measurement_id"]: row for row in manifest if row["split"] == "evaluation"}
    assert report["model_sha256"] == digest(CALIBRATION_FILE)
    assert set(report["qc_by_measurement"]) == evaluation.keys()
    assert {row["measurement_id"] for row in report["predictions"]} == evaluation.keys()

    rejected = []
    for ident, qc in report["qc_by_measurement"].items():
        accepted = evaluation[ident]["accepted_shot_numbers"]
        rejected_numbers = [shot["shot_number"] for shot in qc["rejected"]]
        assert sorted(accepted + rejected_numbers) == list(range(6, 6 + qc["retained_shots"]))
        rejected.extend(qc["rejected"])
    assert report["rejected_shots"] == len(rejected)
    assert report["rejection_reasons"] == Counter(
        reason for shot in rejected for reason in shot["reasons"]
    )

    variants = ("single_shot", "median", "aggregate")
    for oxide, comparison in report["oxide_metrics"].items():
        rows = [row for row in report["predictions"] if row["oxide"] == oxide]
        paired = [row for row in rows if all(row[key] is not None for key in variants)]
        assert comparison["all"] == {key: metrics(rows, key) for key in variants}
        assert comparison["paired"] == {key: metrics(paired, key) for key in variants}


def test_split_groups_include_byte_identical_measurements():
    records = [
        {
            "measurement_id": f"measurement-{idx}",
            "physical_sample_id": f"sample-{idx}",
            "family_id": f"family-{idx}",
            "session_id": f"session-{idx}",
            "composition_row": {"Sample Name": f"sample-{idx}"},
            "input_sha256": "a" * 64,
        }
        for idx in range(2)
    ]
    assert [set(group) for group in connected_groups(records)] == [
        {"measurement-0", "measurement-1"}
    ]


def test_mae_excludes_unavailable_predictions():
    rows = [{"truth": 3, "estimate": None}, {"truth": 4, "estimate": 6}]
    assert metrics(rows, "estimate") == {
        "eligible": 2,
        "reported": 1,
        "mae": 2.0,
        "rmse": 2.0,
        "bias": 2.0,
    }
