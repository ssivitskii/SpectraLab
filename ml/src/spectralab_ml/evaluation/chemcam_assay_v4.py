"""Build the v4 assay calibration: full-spectrum PLS for SiO2, Al2O3 and MgO.

Same protocol as v3 on the 127 ChemCam development standards and the same
group-disjoint split (seed 20261129): PLS is fitted on "fit", the number of
components is chosen by grouped cross-validation inside "fit" only, conformal
residuals come from "calibration", and v3 is compared with v4 on "evaluation".
FeOT, CaO and TiO2 keep their v3 line models unchanged.

The choice of PLS for these three oxides came from the grouped cross-validation
in chemcam_cv_benchmark, which included the evaluation standards. The v3/v4
comparison on "evaluation" is therefore a confirmation, not an independent test.
"""

from __future__ import annotations

import argparse
import io
import json
import shutil
import zipfile
from pathlib import Path

import numpy as np
from sklearn.cross_decomposition import PLSRegression
from sklearn.model_selection import GroupKFold

from spectralab_ml.config import repository_root
from spectralab_ml.data.chemcam_measurements import read_chemcam_ccs_shots
from spectralab_ml.data.shot_series import aggregate_shot_series
from spectralab_ml.evaluation.chemcam_cv_benchmark import INNER_FOLDS, fit_pls
from spectralab_ml.evaluation.real_pipeline_benchmark import (
    assign_splits,
    connected_groups,
    digest,
    load_development,
    metrics,
    write_json,
)
from spectralab_ml.models.quantitative import (
    OXIDE_FACTORS,
    PLS_FILE,
    SPECIES_LINES,
    QuantitativeAssayRegressor,
    SpeciesCalibrationData,
    assess_pls,
    extract_species_line_features,
    norm3_on_axis,
)

PLS_SPECIES = ("SiO2", "Al2O3", "MgO")
LINE_SPECIES = tuple(sp for sp in OXIDE_FACTORS if sp not in PLS_SPECIES)


def write_npz(path: Path, arrays: dict[str, np.ndarray]) -> None:
    """Byte-reproducible .npz: fixed member order, timestamps and permissions."""
    with zipfile.ZipFile(path, "w") as archive:
        for name in sorted(arrays):
            buffer = io.BytesIO()
            np.save(buffer, np.asarray(arrays[name]), allow_pickle=False)
            info = zipfile.ZipInfo(f"{name}.npy", date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, buffer.getvalue())


def load_rows(root: Path) -> tuple[list[dict], np.ndarray]:
    _, _, _, compositions, records, _ = load_development(root)
    splits = assign_splits(records)
    group_of = {
        member: index
        for index, members in enumerate(connected_groups(records))
        for member in members
    }
    rows, axis = [], None
    for r in records:
        if digest(root / r["label_local_relative_path"]) != r["label_sha256"]:
            raise ValueError(f"PDS label checksum mismatch for {r['measurement_id']}")
        if compositions[r["composition_row_number"] - 2] != r["composition_row"]:
            raise ValueError("Assay row does not match pinned chemistry")
        wave, shots, _ = read_chemcam_ccs_shots(root / r["local_relative_path"], r["input_sha256"])
        aggregate = aggregate_shot_series(wave, shots[5:]).intensity
        if aggregate is None:
            continue
        axis = wave if axis is None else axis
        rows.append(
            {
                "id": r["measurement_id"],
                "split": splits[r["measurement_id"]],
                "group": group_of[r["measurement_id"]],
                "wave": wave,
                "aggregate": aggregate,
                "truth": {
                    sp: float(r["composition_row"][sp])
                    for sp in SPECIES_LINES
                    if r["composition_row"].get(sp) and 0 < float(r["composition_row"][sp]) <= 100
                },
            }
        )
    for row in rows:
        row["x"] = norm3_on_axis(axis, row["wave"], row["aggregate"])
    return rows, axis


def domain_statistics(model: PLSRegression, x_fit: np.ndarray, x_new: np.ndarray):
    """Hotelling T2 and residual Q of new spectra relative to one fitted PLS model."""
    mean = x_fit.mean(axis=0)
    train_scores = (x_fit - mean) @ model.x_rotations_
    inv_cov = np.linalg.inv(np.atleast_2d(np.cov(train_scores.T)))
    centred = x_new - mean
    scores = centred @ model.x_rotations_
    leverage = np.einsum("ij,jk,ik->i", scores, inv_cov, scores)
    residual_q = np.sum((centred - scores @ model.x_loadings_.T) ** 2, axis=1)
    return leverage, residual_q


def out_of_fold_domain(x: np.ndarray, y: np.ndarray, groups: np.ndarray, components: int):
    """T2 and Q of each fit spectrum under a model trained without its group.

    In-sample statistics understate how far a new spectrum sits from the model
    (the PLS fit absorbs the training spectra), so the domain limits use these
    out-of-fold values instead; the calibration split stays reserved for conformal.
    """
    leverage, residual_q = np.empty(len(y)), np.empty(len(y))
    folds = min(INNER_FOLDS, len(np.unique(groups)))
    for train, held in GroupKFold(folds).split(x, y, groups):
        model = PLSRegression(n_components=components, scale=False).fit(x[train], y[train])
        leverage[held], residual_q[held] = domain_statistics(model, x[train], x[held])
    return leverage, residual_q


def fit_species(
    rows: list[dict], species: str, axis: np.ndarray
) -> tuple[SpeciesCalibrationData, dict]:
    def selected(split: str) -> list[dict]:
        return [
            r
            for r in rows
            if r["split"] == split and species in r["truth"] and np.isfinite(r["x"]).all()
        ]

    fit, calibration = selected("fit"), selected("calibration")
    x = np.asarray([r["x"] for r in fit])
    y = np.asarray([r["truth"][species] for r in fit])
    groups = np.asarray([r["group"] for r in fit])
    model, components = fit_pls(x, y, groups)
    mean = x.mean(axis=0)
    coef = model.coef_.reshape(-1)
    intercept = float(np.ravel(model.intercept_)[0] - mean @ coef)
    if not np.allclose(x @ coef + intercept, model.predict(x).ravel()):
        raise ValueError("PLS coefficients do not reproduce the fitted model")
    rotations, loadings = model.x_rotations_, model.x_loadings_
    scores = (x - mean) @ rotations
    inv_cov = np.linalg.inv(np.atleast_2d(np.cov(scores.T)))
    leverage, residual_q = out_of_fold_domain(x, y, groups, components)
    cal = SpeciesCalibrationData(
        indices=[],
        coef=coef,
        intercept=intercept,
        conformal_residuals=np.array([]),
        mean_features=mean,
        inv_cov=inv_cov,
        h_star=float(np.quantile(leverage, 0.95)),
        representation="norm3",
        axis=axis,
        rotations=rotations,
        loadings=loadings,
        q_star=float(np.quantile(residual_q, 0.95)),
    )
    residuals, statuses = [], {}
    for r in calibration:
        lines = extract_species_line_features(
            r["wave"], r["aggregate"], species, unavailable=np.nan
        )
        assessment = assess_pls(cal, r["x"], lines)
        statuses[assessment.status] = statuses.get(assessment.status, 0) + 1
        if assessment.status in {"in_domain", "near_boundary"}:
            residuals.append(abs(r["truth"][species] - assessment.value))
    cal.conformal_residuals = np.sort(np.asarray(residuals))
    return cal, {
        "components": int(components),
        "fit": len(fit),
        "calibration": len(calibration),
        "calibration_statuses": statuses,
        "conformal_residuals": len(residuals),
        "h_star": cal.h_star,
        "q_star": cal.q_star,
    }


def compare(
    rows: list[dict], v3: QuantitativeAssayRegressor, v4: QuantitativeAssayRegressor
) -> dict:
    evaluation = [r for r in rows if r["split"] == "evaluation"]
    records = {sp: [] for sp in OXIDE_FACTORS}
    for r in evaluation:
        old = {p.species: p for p in v3.predict(r["wave"], r["aggregate"]).predictions}
        new = {p.species: p for p in v4.predict(r["wave"], r["aggregate"]).predictions}
        for sp, truth in r["truth"].items():
            if sp in LINE_SPECIES and old[sp] != new[sp]:
                raise ValueError(f"v4 changed the unchanged line model for {sp}")
            records[sp].append(
                {
                    "measurement_id": r["id"],
                    "truth": truth,
                    **{
                        f"{name}_{field}": getattr(p[sp], attr)
                        for name, p in (("v3", old), ("v4", new))
                        for field, attr in (
                            ("value", "value_wt_percent"),
                            ("low", "lower_wt_percent"),
                            ("high", "upper_wt_percent"),
                            ("status", "status"),
                        )
                    },
                }
            )
    result = {}
    for sp in PLS_SPECIES:
        entry = {}
        for name in ("v3", "v4"):
            reported = [r for r in records[sp] if r[f"{name}_value"] is not None]
            rows_for_metrics = [
                {"truth": r["truth"], "estimate": r[f"{name}_value"]} for r in records[sp]
            ]
            entry[name] = {
                **metrics(rows_for_metrics, "estimate"),
                "coverage_95": float(
                    np.mean([r[f"{name}_low"] <= r["truth"] <= r[f"{name}_high"] for r in reported])
                )
                if reported
                else None,
                "mean_width_95": float(
                    np.mean([r[f"{name}_high"] - r[f"{name}_low"] for r in reported])
                )
                if reported
                else None,
            }
        paired = [r for r in records[sp] if r["v3_value"] is not None and r["v4_value"] is not None]
        entry["paired"] = {
            name: metrics(
                [{"truth": r["truth"], "estimate": r[f"{name}_value"]} for r in paired], "estimate"
            )
            for name in ("v3", "v4")
        }
        entry["predictions"] = records[sp]
        result[sp] = entry
    return result


def build(
    root: Path | None = None, output_dir: Path | None = None, *, install: bool = False
) -> dict:
    root = root or repository_root()
    rows, axis = load_rows(root)
    pls, fitting = {}, {}
    for sp in PLS_SPECIES:
        pls[sp], fitting[sp] = fit_species(rows, sp, axis)
    out = output_dir or root / "reports" / "chemcam_assay_v4"
    out.mkdir(parents=True, exist_ok=True)
    arrays = {"axis": axis, "species": np.array(PLS_SPECIES)}
    for sp, cal in pls.items():
        arrays.update(
            {
                f"{sp}/coef": cal.coef,
                f"{sp}/intercept": np.float64(cal.intercept),
                f"{sp}/mean": cal.mean_features,
                f"{sp}/rotations": cal.rotations,
                f"{sp}/loadings": cal.loadings,
                f"{sp}/inv_cov": cal.inv_cov,
                f"{sp}/h_star": np.float64(cal.h_star),
                f"{sp}/q_star": np.float64(cal.q_star),
                f"{sp}/residuals": cal.conformal_residuals,
            }
        )
    artifact = out / PLS_FILE.name
    write_npz(artifact, arrays)
    v3 = QuantitativeAssayRegressor(pls_file=None)
    v4 = QuantitativeAssayRegressor(pls_file=artifact)
    if v3.model_version != "3" or v4.model_version != "4":
        raise ValueError("Unexpected model versions")
    summary = {
        "scope": "measured_development",
        "not_independent_final": True,
        "selection_caveat": (
            "PLS for SiO2, Al2O3 and MgO was chosen by grouped CV over all 127 development "
            "standards, including the evaluation split; this comparison confirms, it does "
            "not independently test that choice."
        ),
        "instrument": "chemcam-lanl-testbed",
        "split_seed": 20261129,
        "split_counts": {
            s: sum(r["split"] == s for r in rows) for s in ("fit", "calibration", "evaluation")
        },
        "artifact_sha256": digest(artifact),
        "v3_calibration_sha256": v3.calibration_sha256,
        "pls_species": list(PLS_SPECIES),
        "unchanged_line_species": list(LINE_SPECIES),
        "domain_rule": (
            "out_of_domain if T2 > 1.8 h* or Q > 1.8 q*; h*, q* = 95th percentile of "
            "out-of-fold (grouped, inside fit) T2 and Q"
        ),
        "fitting": fitting,
        "evaluation": compare(rows, v3, v4),
    }
    write_json(out / "summary.json", summary)
    if install:
        shutil.copyfile(artifact, PLS_FILE)
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--install", action="store_true", help="Copy the artifact into the package")
    args = parser.parse_args()
    result = build(output_dir=args.output_dir, install=args.install)
    print(
        json.dumps(
            {sp: {k: e[k] for k in ("v3", "v4")} for sp, e in result["evaluation"].items()},
            indent=2,
            ensure_ascii=False,
            default=str,
        )[:4000]
    )
