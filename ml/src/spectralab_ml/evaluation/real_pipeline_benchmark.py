"""Group-disjoint development assay benchmark on checksum-verified ChemCam shots."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
from collections import Counter
from dataclasses import asdict
from pathlib import Path

import numpy as np
from sklearn.linear_model import Ridge
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from spectralab_ml.config import repository_root
from spectralab_ml.data.chemcam_measurements import read_chemcam_ccs_shots
from spectralab_ml.data.shot_series import DEFAULT_POLICY, aggregate_shot_series
from spectralab_ml.models.explainability import analyze_spectral_explainability
from spectralab_ml.models.quantitative import (
    CALIBRATION_FILE,
    SPECIES_LINES,
    QuantitativeAssayRegressor,
    SpeciesCalibrationData,
    extract_species_line_features,
)
from spectralab_ml.simulation.diagnostics import analyze_plasma_diagnostics
from spectralab_ml.simulation.self_absorption import (
    analyze_self_absorption,
    cf_libs_from_fit,
)


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def connected_groups(records: list[dict]) -> list[list[str]]:
    """Keep connected materials, aliases, families, sessions and input bytes together."""
    groups: list[tuple[set[tuple[str, str]], list[str]]] = []
    for record in records:
        keys = {(k, record[k]) for k in ("physical_sample_id", "family_id", "session_id")}
        alias = re.sub(r"[^a-z0-9]", "", record["composition_row"]["Sample Name"].lower())
        if alias:
            keys.add(("published_name", alias))
        if checksum := record.get("input_sha256"):
            keys.add(("input_sha256", checksum))
        members = [record["measurement_id"]]
        for other, ids in groups[:]:
            if keys & other:
                keys |= other
                members.extend(ids)
                groups.remove((other, ids))
        groups.append((keys, members))
    return sorted((members for _, members in groups), key=min)


def assign_splits(records: list[dict]) -> dict[str, str]:
    groups = connected_groups(records)
    rng = np.random.default_rng(20261129)
    result = {}
    for i in rng.permutation(len(groups)):
        split = (
            "fit"
            if len(result) < 0.50 * len(records)
            else "calibration"
            if len(result) < 0.80 * len(records)
            else "evaluation"
        )
        result.update(dict.fromkeys(groups[i], split))
    return result


CHEMISTRY = "data/raw/chemcam_external/ccam_calibration_compositions.csv"
# Fields added for the v4 PLS representation; the v3 line artifact keeps its schema.
V4_ONLY_FIELDS = {"representation", "axis", "rotations", "loadings", "q_star"}


def load_development(root: Path) -> tuple[Path, dict, str, list[dict], list[dict], list[dict]]:
    """Frozen development intake with verified chemistry; held-out test spectra are not loaded."""
    intake_path = root / "data/reference/chemcam_adaptation_intake.json"
    intake = json.loads(intake_path.read_bytes())
    if intake["provenance"]["wavelength_medium"] != "vacuum":
        raise ValueError("Unexpected wavelength convention")
    if digest(root / CHEMISTRY) != intake["pinned_inputs"][CHEMISTRY]:
        raise ValueError("Composition source checksum mismatch")
    with (root / CHEMISTRY).open(encoding="utf-8-sig", newline="") as stream:
        compositions = list(csv.DictReader(stream))
    records = [r for r in intake["records"] if r["role"] == "development"]
    excluded = [r for r in records if r["status"] != "downloaded"]
    amendment = json.loads(
        (intake_path.parent / "chemcam_adaptation_source_amendments.json").read_bytes()
    )
    if (
        amendment["intake_sha256"] != digest(intake_path)
        or amendment["locked_before_predictions"] is not True
    ):
        raise ValueError("Intake does not match frozen source amendment")
    if {r["measurement_id"] for r in excluded} != {
        e["measurement_id"] for e in amendment["exclusions"]
    }:
        raise ValueError("Unexpected source exclusion")
    records = [r for r in records if r["status"] == "downloaded"]
    return intake_path, intake, CHEMISTRY, compositions, records, excluded


def write_json(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n")


SILICA_CONTEXT = tuple(SPECIES_LINES)
SILICA_ALPHA = 10.0


def feature_matrix(rows: list[dict], species: tuple[str, ...]) -> np.ndarray:
    return np.asarray([np.concatenate([r["features"][sp] for sp in species]) for r in rows])


def silica_cross_validation(rows: list[dict], records: list[dict]) -> dict:
    """Compare fixed representations on held-out connected groups within fit only."""
    train = [
        r
        for r in rows
        if r["split"] == "fit" and "SiO2" in r["truth"] and r["aggregate"] is not None
    ]
    fit_ids = {r["id"] for r in rows if r["split"] == "fit"}
    groups = connected_groups([r for r in records if r["measurement_id"] in fit_ids])
    group_ids = {ident: idx for idx, members in enumerate(groups) for ident in members}
    labels = np.asarray([r["truth"]["SiO2"] for r in train])
    folds = []
    lines = feature_matrix(train, ("SiO2",))
    matrix = feature_matrix(train, SILICA_CONTEXT)
    for fit, valid in GroupKFold(5).split(lines, labels, [group_ids[r["id"]] for r in train]):
        fold = {"validation_ids": [train[i]["id"] for i in valid]}
        for name, features, alpha in (("two_lines", lines, 1.0), ("matrix", matrix, SILICA_ALPHA)):
            covered = np.isfinite(features[fit]).all(axis=0)
            x = features[:, covered]
            model = make_pipeline(StandardScaler(), Ridge(alpha=alpha)).fit(x[fit], labels[fit])
            estimates = np.clip(model.predict(x[valid]), 0, 100)
            fold[name + "_mae"] = float(np.abs(labels[valid] - estimates).mean())
        fold["median_mae"] = float(np.abs(labels[valid] - np.median(labels[fit])).mean())
        folds.append(fold)
    return {
        "fit_count": len(train),
        "group_count": len(set(group_ids.values())),
        "folds": folds,
        "alpha": SILICA_ALPHA,
        "context_species": list(SILICA_CONTEXT),
    }


def fit_species(
    rows: list[dict], species: str, *, context: tuple[str, ...] = ()
) -> SpeciesCalibrationData:
    def selected(split: str) -> list[dict]:
        return [
            r
            for r in rows
            if r["split"] == split and species in r["truth"] and r["aggregate"] is not None
        ]

    training, calibration = selected("fit"), selected("calibration")
    fit = feature_matrix(training, context or (species,))
    calib = feature_matrix(calibration, context or (species,))
    y = np.asarray([r["truth"][species] for r in training])
    y_cal = np.asarray([r["truth"][species] for r in calibration])
    indices = np.flatnonzero(np.isfinite(fit).all(axis=0))
    x = fit[:, indices]
    center = x.mean(axis=0)
    scale = x.std(axis=0)
    scale[scale < 1e-10] = 1.0
    z = (x - center) / scale
    model = Ridge(alpha=SILICA_ALPHA if context else 1.0).fit(z, y)
    coef = model.coef_ / scale
    intercept = float(model.intercept_ - center @ coef)
    inverse = np.linalg.pinv(np.atleast_2d(np.cov(z.T)) + 0.01 * np.eye(len(indices)))
    inverse = inverse / np.outer(scale, scale)
    distances = np.einsum("ij,jk,ik->i", x - center, inverse, x - center)
    cutoff = float(np.quantile(distances, 0.95))
    held = calib[:, indices]
    distances_cal = np.einsum("ij,jk,ik->i", held - center, inverse, held - center)
    valid = np.isfinite(held).all(axis=1) & (distances_cal <= 1.8 * cutoff) & (held > 0).any(axis=1)
    if context:
        valid &= (feature_matrix(calibration, (species,)) > 0).any(axis=1)
    residuals = np.sort(np.abs(y_cal[valid] - np.clip(held[valid] @ coef + intercept, 0, 100)))
    return SpeciesCalibrationData(
        indices.tolist(), coef, intercept, residuals, center, inverse, cutoff, context
    )


def metrics(rows: list[dict], key: str) -> dict:
    available = [r for r in rows if r[key] is not None]
    result = {"eligible": len(rows), "reported": len(available)}
    if available:
        error = np.array([r[key] - r["truth"] for r in available])
        result.update(
            mae=float(np.mean(abs(error))),
            rmse=float(np.sqrt(np.mean(error**2))),
            bias=float(np.mean(error)),
        )
    return result


class RealPipelineBenchmark:
    def __init__(self, root: Path | None = None):
        self.root = root or repository_root()

    def run_benchmark(
        self, max_standards: int | None = None, output_dir: Path | None = None
    ) -> dict:
        if max_standards is not None and max_standards < 1:
            raise ValueError("max_standards must be positive")
        intake_path, intake, chemistry, compositions, records, excluded = load_development(
            self.root
        )
        splits = assign_splits(records)
        rows, manifest = [], []
        evaluation_qc = {}
        for r in records:
            if digest(self.root / r["label_local_relative_path"]) != r["label_sha256"]:
                raise ValueError(f"PDS label checksum mismatch for {r['measurement_id']}")
            wave, shots, _ = read_chemcam_ccs_shots(
                self.root / r["local_relative_path"], r["input_sha256"]
            )
            retained_shots = shots[5:]
            agg = aggregate_shot_series(wave, retained_shots)
            if compositions[r["composition_row_number"] - 2] != r["composition_row"]:
                raise ValueError("Assay row does not match pinned chemistry")
            ident = r["measurement_id"]
            median = None
            if splits[ident] == "evaluation":
                median = np.median(retained_shots, axis=0)
                evaluation_qc[ident] = {
                    "retained_shots": len(retained_shots),
                    "rejected": [
                        {"shot_number": shot["shot_index"] + 6, "reasons": shot["reasons"]}
                        for shot in agg.receipt["shots"]
                        if shot["status"] == "rejected_quality"
                    ],
                }
            truth = {
                sp: float(r["composition_row"][sp])
                for sp in SPECIES_LINES
                if r["composition_row"].get(sp) and 0 < float(r["composition_row"][sp]) <= 100
            }
            manifest.append(
                {
                    **{
                        k: r[k]
                        for k in (
                            "measurement_id",
                            "physical_sample_id",
                            "family_id",
                            "session_id",
                            "instrument_id",
                            "url",
                            "input_sha256",
                            "label_sha256",
                            "composition_row_number",
                        )
                    },
                    "split": splits[ident],
                    "accepted_shot_numbers": [i + 6 for i in agg.receipt["accepted_shot_indices"]],
                    "qc_status": agg.receipt["status"],
                    "assay_wt_percent": {sp: truth.get(sp) for sp in SPECIES_LINES},
                }
            )
            rows.append(
                {
                    "id": ident,
                    "split": splits[ident],
                    "truth": truth,
                    "wave": wave,
                    "single": shots[5].copy(),
                    "median": median,
                    "aggregate": agg.intensity,
                    "features": {
                        sp: extract_species_line_features(
                            wave, agg.intensity, sp, unavailable=np.nan
                        )
                        for sp in SPECIES_LINES
                    }
                    if agg.intensity is not None
                    else {},
                }
            )
        calibrations = {sp: fit_species(rows, sp) for sp in SPECIES_LINES}
        baseline = QuantitativeAssayRegressor(calibrations.copy())
        local_indices = {sp: c.indices for sp, c in calibrations.items()}
        silica_cv = silica_cross_validation(rows, records)
        calibrations["SiO2"] = fit_species(rows, "SiO2", context=SILICA_CONTEXT)
        model = QuantitativeAssayRegressor(calibrations)
        artifact = {
            "model_id": model.model_id,
            "version": model.model_version,
            "intake_sha256": digest(intake_path),
            "chemistry_sha256": intake["pinned_inputs"][chemistry],
            "species": {
                sp: {
                    k: v.tolist() if isinstance(v, np.ndarray) else v
                    for k, v in asdict(cal).items()
                    if k not in V4_ONLY_FIELDS
                }
                for sp, cal in calibrations.items()
            },
        }
        fit_rows = [r for r in rows if r["split"] == "fit" and r["aggregate"] is not None]
        artifact["pca_indices"] = local_indices
        artifact["pca_fit"] = [
            np.concatenate([r["features"][sp][local_indices[sp]] for sp in SPECIES_LINES]).tolist()
            for r in fit_rows
        ]
        artifact["fit_ids"] = [r["id"] for r in fit_rows]
        out = output_dir or self.root / "reports/chemcam_assay_v3"
        out.mkdir(exist_ok=True, parents=True)
        write_json(out / CALIBRATION_FILE.name, artifact)
        eval_rows = [r for r in rows if r["split"] == "evaluation"][:max_standards]
        predictions, physical, silica_comparison, aggregation_comparison = [], [], [], []
        for row in eval_rows:
            wave, aggregate = row["wave"], row["aggregate"]
            single = {p.species: p for p in model.predict(wave, row["single"]).predictions}
            median = {p.species: p for p in model.predict(wave, row["median"]).predictions}
            combined = {}
            if aggregate is not None:
                combined = {p.species: p for p in model.predict(wave, aggregate).predictions}
                plasma = analyze_plasma_diagnostics(wave, aggregate, element="Fe")
                diag = plasma.summary
                te = diag["temperature_k"] if diag["diagnostics_ready"] else None
                cf = cf_libs_from_fit(wave, aggregate, plasma.boltzmann, medium="vacuum")
                absorption = analyze_self_absorption(wave, aggregate)
                physical.append(
                    {
                        "measurement_id": row["id"],
                        "temperature_k": te,
                        "stark": plasma.stark.to_dict(),
                        "temperature_reasons": diag["temperature_reasons"],
                        "accepted_fe_lines": diag["boltzmann_points_count"],
                        "fe_line_checks": diag["line_checks"],
                        "cf_libs": cf.to_dict() if cf.elements else None,
                        "cf_libs_status": cf.status,
                        "cf_temperature_element": cf.temperature_element,
                        "self_absorption_factor": absorption.mean_self_absorption_factor,
                        "self_absorption_doublets": [d.to_dict() for d in absorption.doublets],
                        "line_blends": analyze_spectral_explainability(wave, aggregate).blend_count,
                    }
                )
            if "SiO2" in row["truth"]:
                old = (
                    baseline.predict(wave, aggregate, targets=["SiO2"]).predictions[0]
                    if aggregate is not None
                    else None
                )
                new = combined.get("SiO2")
                silica_comparison.append(
                    {
                        "measurement_id": row["id"],
                        "truth": row["truth"]["SiO2"],
                        "v2": old.value_wt_percent if old else None,
                        "v3": new.value_wt_percent if new else None,
                        "v2_status": old.status if old else "insufficient_series",
                        "v3_status": new.status if new else "insufficient_series",
                    }
                )
            for sp, truth in row["truth"].items():
                p = combined.get(sp)
                predictions.append(
                    {
                        "measurement_id": row["id"],
                        "oxide": sp,
                        "truth": truth,
                        "single_shot": single[sp].value_wt_percent,
                        "single_status": single[sp].status,
                        "aggregate": p.value_wt_percent if p else None,
                        "low": p.lower_wt_percent if p else None,
                        "high": p.upper_wt_percent if p else None,
                        "status": p.status if p else "insufficient_series",
                    }
                )
                aggregation_comparison.append(
                    {
                        **predictions[-1],
                        "median": median[sp].value_wt_percent,
                        "median_status": median[sp].status,
                    }
                )
        by_oxide = {}
        for sp in SPECIES_LINES:
            subset = [r for r in predictions if r["oxide"] == sp]
            reported = [r for r in subset if r["aggregate"] is not None]
            paired = [r for r in reported if r["single_shot"] is not None]
            by_oxide[sp] = {
                **metrics(subset, "aggregate"),
                "coverage_95": float(
                    np.mean([r["low"] <= r["truth"] <= r["high"] for r in reported])
                )
                if reported
                else None,
                "mean_width": float(np.mean([r["high"] - r["low"] for r in reported]))
                if reported
                else None,
                "paired_single": metrics(paired, "single_shot"),
                "paired_qc": metrics(paired, "aggregate"),
            }
        paired_silica = [
            r for r in silica_comparison if r["v2"] is not None and r["v3"] is not None
        ]
        summary = {
            "silica_cross_validation": silica_cv,
            "silica_development_comparison": {
                "all": {v: metrics(silica_comparison, v) for v in ("v2", "v3")},
                "paired": {v: metrics(paired_silica, v) for v in ("v2", "v3")},
                "predictions": silica_comparison,
            },
            "scope": "measured_development",
            "instrument": "chemcam-lanl-testbed",
            "model_sha256": digest(out / CALIBRATION_FILE.name),
            "seed": 20261129,
            "split_counts": {
                s: list(splits.values()).count(s) for s in ("fit", "calibration", "evaluation")
            },
            "evaluated": len(eval_rows),
            "source_excluded": [r["measurement_id"] for r in excluded],
            "transfer_profile": "identity",
            "discard_first_shots": 5,
            "qc_policy": DEFAULT_POLICY.receipt(),
            "single_shot_number": 6,
            "oxide_metrics": by_oxide,
            "physical_diagnostics": physical,
        }
        write_json(out / "summary.json", summary)
        write_json(
            out / "manifest.json",
            {
                "assay_source_sha256": artifact["chemistry_sha256"],
                "assay_basis": "published composition table; null = missing or zero, not exact",
                "assay_uncertainty": None,
                "assay_lod": None,
                "axis": {"units": "nm", "medium": "vacuum"},
                "inputs": manifest,
            },
        )
        with (out / "predictions.csv").open("w", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(predictions[0]), lineterminator="\n")
            writer.writeheader()
            writer.writerows(predictions)
        compared = ("single_shot", "median", "aggregate")
        aggregation_metrics = {}
        for sp in SPECIES_LINES:
            eligible = [row for row in aggregation_comparison if row["oxide"] == sp]
            paired = [row for row in eligible if all(row[key] is not None for key in compared)]
            aggregation_metrics[sp] = {
                "all": {key: metrics(eligible, key) for key in compared},
                "paired": {key: metrics(paired, key) for key in compared},
            }
        qc = {row["id"]: evaluation_qc[row["id"]] for row in eval_rows}
        rejected = [shot for series in qc.values() for shot in series["rejected"]]
        write_json(
            out / "shot_aggregation_comparison.json",
            {
                "scope": summary["scope"],
                "model_sha256": summary["model_sha256"],
                "discard_first_shots": summary["discard_first_shots"],
                "aggregation": {
                    "single_shot": "shot_6",
                    "median": "pointwise_median_of_shots_6_onward",
                    "aggregate": "pointwise_median_of_qc_accepted_shots",
                },
                "qc_policy": summary["qc_policy"],
                "retained_shots": sum(series["retained_shots"] for series in qc.values()),
                "rejected_shots": len(rejected),
                "rejection_reasons": dict(
                    Counter(reason for shot in rejected for reason in shot["reasons"])
                ),
                "qc_by_measurement": qc,
                "oxide_metrics": aggregation_metrics,
                "predictions": aggregation_comparison,
            },
        )
        return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path)
    args = parser.parse_args()
    RealPipelineBenchmark().run_benchmark(output_dir=args.output_dir)
