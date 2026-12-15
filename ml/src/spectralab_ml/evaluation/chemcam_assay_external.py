"""One-shot check of the frozen oxide assay on the held-out ChemCam calib_2021 campaign.

The criteria, inputs and model hashes live in PROTOCOL and were fixed before the
spectra were downloaded. The shipped v4 regressor is applied unchanged through its
public ``predict``; nothing is fitted or tuned here. ``--development`` runs the same
code on the 23 already disclosed development standards as a rehearsal.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.stats import binomtest

from spectralab_ml.config import repository_root
from spectralab_ml.data.chemcam_measurements import read_chemcam_ccs_shots
from spectralab_ml.data.shot_series import aggregate_shot_series
from spectralab_ml.evaluation.chemcam_cv_benchmark import group_bootstrap
from spectralab_ml.evaluation.real_pipeline_benchmark import (
    assign_splits,
    connected_groups,
    digest,
    load_development,
    write_json,
)
from spectralab_ml.models.quantitative import OXIDE_FACTORS, QuantitativeAssayRegressor

PROTOCOL = "data/reference/chemcam_assay_external_v1_protocol.json"
REPORT = "reports/chemcam_assay_external_v1"
PACKAGE = "ml/src/spectralab_ml"
REQUIRED_FROZEN = {
    f"{PACKAGE}/evaluation/chemcam_assay_external.py",
    f"{PACKAGE}/evaluation/chemcam_cv_benchmark.py",
    f"{PACKAGE}/evaluation/real_pipeline_benchmark.py",
    f"{PACKAGE}/models/quantitative.py",
    f"{PACKAGE}/models/chemcam_assay_v3.json",
    f"{PACKAGE}/models/chemcam_assay_v4_pls.npz",
    f"{PACKAGE}/preprocessing/spectrometer_norm.py",
    f"{PACKAGE}/data/chemcam_measurements.py",
    f"{PACKAGE}/data/shot_series.py",
    f"{PACKAGE}/data/wavelengths.py",
    "data/reference/chemcam_adaptation_intake.json",
    "data/reference/chemcam_adaptation_source_amendments.json",
    "uv.lock",
}


def assay_truth(record: dict) -> dict[str, float]:
    """Published oxide wt%; blank or zero stays unknown, as in the v4 training."""
    row = record["composition_row"]
    values = {sp: float(row[sp] or 0) for sp in OXIDE_FACTORS}
    return {sp: value for sp, value in values.items() if 0 < value <= 100}


def rock_like(record: dict) -> bool:
    row = record["composition_row"]
    return float(row["SiO2"] or 0) >= 30 and float(row["MOC total"] or 0) >= 85


def verify_protocol(root: Path) -> dict:
    protocol = json.loads((root / PROTOCOL).read_bytes())
    if missing := REQUIRED_FROZEN - set(protocol["frozen_sha256"]):
        raise ValueError(f"Protocol does not freeze: {', '.join(sorted(missing))}")
    changed = [p for p, sha in protocol["frozen_sha256"].items() if digest(root / p) != sha]
    if changed:
        raise ValueError(f"Frozen protocol inputs changed: {', '.join(changed)}")
    return protocol


def predict_records(root: Path, records: list[dict], compositions: list[dict]) -> list[dict]:
    """One row per standard and oxide with the shipped v4 and the previous v3 answers."""
    models = {"v3": QuantitativeAssayRegressor(pls_file=None), "v4": QuantitativeAssayRegressor()}
    if {name: model.model_version for name, model in models.items()} != {"v3": "3", "v4": "4"}:
        raise ValueError("Unexpected model versions")
    group_of = {
        member: index
        for index, members in enumerate(connected_groups(records))
        for member in members
    }
    axis = models["v4"].calibrations["SiO2"].axis
    rows = []
    for record in records:
        identity = record["measurement_id"]
        if digest(root / record["label_local_relative_path"]) != record["label_sha256"]:
            raise ValueError(f"PDS label checksum mismatch for {identity}")
        if compositions[record["composition_row_number"] - 2] != record["composition_row"]:
            raise ValueError(f"Assay row does not match pinned chemistry for {identity}")
        wave, shots, _ = read_chemcam_ccs_shots(
            root / record["local_relative_path"], record["input_sha256"]
        )
        aggregate = aggregate_shot_series(wave, shots[5:]).intensity
        answers = {
            name: {p.species: p for p in model.predict(wave, aggregate).predictions}
            if aggregate is not None
            else {}
            for name, model in models.items()
        }
        for species, truth in assay_truth(record).items():
            row = {
                "measurement_id": identity,
                "target": record["composition_row"]["Target"],
                "group": group_of[identity],
                "rock_like": rock_like(record),
                "calibration_axis": len(wave) == len(axis) and bool(np.allclose(wave, axis)),
                "oxide": species,
                "truth": truth,
            }
            for name, predictions in answers.items():
                p = predictions.get(species)
                row[f"{name}_status"] = p.status if p else "insufficient_series"
                row[f"{name}_value"] = p.value_wt_percent if p else None
                row[f"{name}_low"] = p.lower_wt_percent if p else None
                row[f"{name}_high"] = p.upper_wt_percent if p else None
            rows.append(row)
    return rows


def mean_difference(first: np.ndarray, second: np.ndarray, groups: np.ndarray) -> dict:
    """Mean of first - second (absolute errors) with a group bootstrap interval."""
    delta = first - second
    return {
        "mean": float(delta.mean()),
        "ci95": group_bootstrap(groups, lambda index: float(delta[index].mean())),
    }


def describe(rows: list[dict], constant: float, name: str = "v4") -> dict:
    """Accuracy of the answered standards, next to a constant development median."""
    statuses: dict[str, int] = {}
    for row in rows:
        statuses[row[f"{name}_status"]] = statuses.get(row[f"{name}_status"], 0) + 1
    answered = [row for row in rows if row[f"{name}_value"] is not None]
    result = {"eligible": len(rows), "answered": len(answered), "statuses": statuses}
    if not answered:
        return result
    truth = np.array([row["truth"] for row in answered])
    value = np.array([row[f"{name}_value"] for row in answered])
    low = np.array([row[f"{name}_low"] for row in answered])
    high = np.array([row[f"{name}_high"] for row in answered])
    groups = np.array([row["group"] for row in answered])
    error = np.abs(value - truth)
    covered = int(np.sum((low <= truth) & (truth <= high)))
    return result | {
        "mae": float(error.mean()),
        "mae_ci95": group_bootstrap(groups, lambda index: float(error[index].mean())),
        "median_absolute_error": float(np.median(error)),
        "rmse": float(np.sqrt(np.mean(error**2))),
        "bias": float(np.mean(value - truth)),
        "covered_95": covered,
        "coverage_95": covered / len(answered),
        "coverage_p_value": float(binomtest(covered, len(answered), 0.95, "less").pvalue),
        "mean_width_95": float(np.mean(high - low)),
        "constant_mae": float(np.abs(constant - truth).mean()),
        "versus_constant": mean_difference(error, np.abs(constant - truth), groups),
    }


def judge(result: dict, reference_mae: float, criteria: dict) -> dict:
    """The four criteria fixed before the data were opened."""
    if not result["answered"]:
        return {"confirmed": False, "availability": False}
    interval = result["versus_constant"]["ci95"]
    checks = {
        "availability": result["answered"] / result["eligible"]
        >= criteria["minimum_answered_fraction"],
        "accuracy_transfers": result["mae"] <= criteria["maximum_mae_ratio"] * reference_mae,
        "better_than_constant": interval is not None and interval[1] < 0,
        "interval_coverage": result["coverage_p_value"] >= criteria["coverage_alpha"],
    }
    return {"confirmed": all(checks.values()), **checks}


def evaluate(rows: list[dict], protocol: dict) -> dict:
    report = {}
    for species in OXIDE_FACTORS:
        selected = [row for row in rows if row["oxide"] == species]
        constant = protocol["constant_wt_percent"][species]
        reference = protocol["development_mae"][species]
        result = describe(selected, constant)
        entry = {
            "development_mae": reference,
            "v4": result,
            "verdict": judge(result, reference, protocol["criteria"]),
            "rock_like": describe([row for row in selected if row["rock_like"]], constant),
        }
        if species in protocol["pls_species"]:
            entry["v3"] = describe(selected, constant, "v3")
            paired = [
                row
                for row in selected
                if row["v3_value"] is not None and row["v4_value"] is not None
            ]
            if paired:
                errors = {
                    name: np.array([abs(row[f"{name}_value"] - row["truth"]) for row in paired])
                    for name in ("v3", "v4")
                }
                groups = np.array([row["group"] for row in paired])
                entry["v4_minus_v3"] = {
                    "paired": len(paired),
                    "mae": {name: float(values.mean()) for name, values in errors.items()},
                    **mean_difference(errors["v4"], errors["v3"], groups),
                }
        report[species] = entry
    return report


def run(root: Path, *, development: bool = False) -> dict:
    """Evaluate the held-out campaign, or rehearse on the development evaluation split."""
    _, intake, _, compositions, disclosed, _ = load_development(root)
    protocol = json.loads((root / PROTOCOL).read_bytes()) if development else verify_protocol(root)
    if development:
        splits = assign_splits(disclosed)
        records = [r for r in disclosed if splits[r["measurement_id"]] == "evaluation"]
    else:
        records = [r for r in intake["records"] if r["role"] == "test"]
        for key in ("physical_sample_id", "family_id", "session_id", "input_sha256"):
            if {r[key] for r in records} & {r[key] for r in disclosed}:
                raise ValueError(f"Held-out campaign shares {key} with development")
    rows = predict_records(root, records, compositions)
    return {
        "scope": "development_rehearsal" if development else "held_out_campaign",
        "protocol_sha256": digest(root / PROTOCOL),
        "standards": len(records),
        "groups": len(connected_groups(records)),
        "off_calibration_axis": len(
            {row["measurement_id"] for row in rows if not row["calibration_axis"]}
        ),
        "oxides": evaluate(rows, protocol),
        "predictions": rows,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--development", action="store_true", help="Rehearse on disclosed data")
    args = parser.parse_args()
    base = repository_root()
    if not args.development and (base / REPORT / "summary.json").exists():
        parser.error("The one-shot report already exists; it is not recomputed in place")
    summary = run(base, development=args.development)
    if not args.development:
        (base / REPORT).mkdir(parents=True, exist_ok=True)
        write_json(base / REPORT / "summary.json", summary)
    for oxide, entry in summary["oxides"].items():
        shown = {k: entry["v4"].get(k) for k in ("eligible", "answered", "mae", "coverage_95")}
        print(oxide, json.dumps(shown), json.dumps(entry["verdict"]))
