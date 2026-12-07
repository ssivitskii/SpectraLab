"""Grouped cross-validated detection and assay benchmark on ChemCam development standards.

Two questions on the same 127 checksum-verified development measurements:

1. Element detection. Operational labels come from the frozen intake
   (0 < oxide <= 0.1 wt% negative, >= 1 wt% positive, everything else unknown and
   excluded). Shipped synthetic-trained recognizers are applied unchanged
   (zero-shot transfer); a logistic model on the normalised full spectrum is
   trained and evaluated with nested grouped cross-validation.
2. Oxide assay. A training-median baseline, the project's line-feature Ridge and
   full-spectrum PLS, the field-standard chemometric baseline, share identical
   outer folds. Hyper-parameters are chosen only inside the training part of
   each outer fold.

Connected materials, aliases, families and sessions never cross a fold. All
numbers are development estimates, not an independent final evaluation.
"""

from __future__ import annotations

import argparse
import csv
import json
from itertools import pairwise
from pathlib import Path

import numpy as np
from sklearn.cross_decomposition import PLSRegression
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from spectralab_ml.config import repository_root
from spectralab_ml.data.chemcam_measurements import read_chemcam_ccs_shots
from spectralab_ml.data.shot_series import aggregate_shot_series
from spectralab_ml.evaluation.real_pipeline_benchmark import (
    SILICA_ALPHA,
    SILICA_CONTEXT,
    connected_groups,
    digest,
    load_development,
    write_json,
)
from spectralab_ml.models.quantitative import SPECIES_LINES, extract_species_line_features

SEED = 20261207
OUTER_FOLDS = 5
INNER_FOLDS = 4
BOOTSTRAP = 2000
DETECTION_LABELS = {"Na": "Na2O", "Mg": "MgO", "Ca": "CaO", "Fe": "FeOT"}
ASSAY_OXIDES = ("SiO2", "TiO2", "Al2O3", "FeOT", "MgO", "CaO", "Na2O", "K2O")
PLS_COMPONENTS = tuple(range(1, 16))
LOGISTIC_C = (1e-3, 1e-2, 1e-1, 1.0)
SHIPPED_MODELS = ("builtin-nnls", "baseline-nnls", "logistic-ovr", "random-forest")


# --------------------------------------------------------------------------- spectra


def segments(wave: np.ndarray, gap_factor: float = 5.0) -> list[slice]:
    """Contiguous spectrometer ranges, split where the step exceeds gap_factor x median."""
    steps = np.diff(wave)
    if not len(steps):
        return [slice(0, len(wave))]
    cuts = np.flatnonzero(steps > gap_factor * np.median(steps)) + 1
    bounds = [0, *cuts.tolist(), len(wave)]
    return [slice(a, b) for a, b in pairwise(bounds)]


def norm3(wave: np.ndarray, intensity: np.ndarray) -> np.ndarray:
    """Divide each spectrometer range by its total positive emission (ChemCam-style norm)."""
    result = np.asarray(intensity, float).copy()
    for part in segments(wave):
        total = np.clip(result[part], 0, None).sum()
        result[part] = result[part] / total if total > 0 else 0.0
    return result


def resample(reference: np.ndarray, wave: np.ndarray, intensity: np.ndarray) -> np.ndarray:
    """Interpolate onto the reference axis inside each own segment; never bridge gaps."""
    out = np.full(len(reference), np.nan)
    for part in segments(wave):
        w, y = wave[part], intensity[part]
        inside = (reference >= w[0]) & (reference <= w[-1])
        out[inside] = np.interp(reference[inside], w, y)
    return out


# --------------------------------------------------------------------------- statistics


def group_bootstrap(
    groups: np.ndarray, statistic, *, rounds: int = BOOTSTRAP, seed: int = SEED
) -> tuple[float, float] | None:
    """95% percentile interval, resampling whole groups with replacement."""
    unique = np.unique(groups)
    if len(unique) < 2:
        return None
    members = {g: np.flatnonzero(groups == g) for g in unique}
    rng = np.random.default_rng(seed)
    values = []
    for _ in range(rounds):
        picked = rng.choice(unique, size=len(unique), replace=True)
        index = np.concatenate([members[g] for g in picked])
        value = statistic(index)
        if value is not None and np.isfinite(value):
            values.append(value)
    if len(values) < rounds // 2:
        return None
    low, high = np.percentile(values, [2.5, 97.5])
    return float(low), float(high)


def detection_metrics(
    labels: np.ndarray, decisions: np.ndarray, scores: np.ndarray | None, groups: np.ndarray
) -> dict:
    labels = labels.astype(bool)
    decisions = decisions.astype(bool)

    def recall(index):
        positives = labels[index]
        return float(decisions[index][positives].mean()) if positives.any() else None

    def fpr(index):
        negatives = ~labels[index]
        return float(decisions[index][negatives].mean()) if negatives.any() else None

    def auc(index):
        y = labels[index]
        return float(roc_auc_score(y, scores[index])) if 0 < y.sum() < len(y) else None

    everything = np.arange(len(labels))
    result = {
        "positives": int(labels.sum()),
        "negatives": int((~labels).sum()),
        "recall": recall(everything),
        "recall_ci95": group_bootstrap(groups, recall),
        "false_positive_rate": fpr(everything),
        "false_positive_rate_ci95": group_bootstrap(groups, fpr),
    }
    if scores is not None:
        result["roc_auc"] = auc(everything)
        result["roc_auc_ci95"] = group_bootstrap(groups, auc)
    return result


def regression_metrics(truth: np.ndarray, estimate: np.ndarray, groups: np.ndarray) -> dict:
    def rmse(index):
        return float(np.sqrt(np.mean((estimate[index] - truth[index]) ** 2)))

    residual = estimate - truth
    total = np.sum((truth - truth.mean()) ** 2)
    return {
        "n": len(truth),
        "rmse": rmse(np.arange(len(truth))),
        "rmse_ci95": group_bootstrap(groups, rmse),
        "mae": float(np.mean(np.abs(residual))),
        "bias": float(np.mean(residual)),
        "r2": float(1 - np.sum(residual**2) / total) if total > 0 else None,
    }


# --------------------------------------------------------------------------- models


def inner_choice(x: np.ndarray, y: np.ndarray, groups: np.ndarray, candidates, score) -> object:
    """Pick the candidate with the best mean inner-fold score (higher is better)."""
    folds = min(INNER_FOLDS, len(np.unique(groups)))
    best, best_value = candidates[0], -np.inf
    for candidate in candidates:
        values = []
        for fit, valid in GroupKFold(folds).split(x, y, groups):
            value = score(candidate, x[fit], y[fit], x[valid], y[valid])
            if value is not None:
                values.append(value)
        if values and np.mean(values) > best_value:
            best, best_value = candidate, float(np.mean(values))
    return best


def fit_pls(x, y, groups):
    def score(k, xf, yf, xv, yv):
        if k >= min(len(xf), xf.shape[1]):
            return None
        model = PLSRegression(n_components=k, scale=False).fit(xf, yf)
        return -float(np.sqrt(np.mean((np.clip(model.predict(xv).ravel(), 0, 100) - yv) ** 2)))

    k = inner_choice(x, y, groups, PLS_COMPONENTS, score)
    return PLSRegression(n_components=k, scale=False).fit(x, y), k


def fit_logistic(x, y, groups):
    def score(c, xf, yf, xv, yv):
        if len(np.unique(yf)) < 2 or len(np.unique(yv)) < 2:
            return None
        model = logistic(c).fit(xf, yf)
        return float(roc_auc_score(yv, model.predict_proba(xv)[:, 1]))

    c = inner_choice(x, y, groups, LOGISTIC_C, score)
    return logistic(c).fit(x, y), c


def logistic(c: float):
    return make_pipeline(
        StandardScaler(),
        LogisticRegression(C=c, class_weight="balanced", max_iter=5000),
    )


# --------------------------------------------------------------------------- data


def load_standards(root: Path) -> tuple[list[dict], np.ndarray, list[dict]]:
    """Aggregate shots 6..N with the default QC policy; keep groups and labels."""
    _, _, _, compositions, records, excluded = load_development(root)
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
        axis = wave if axis is None else axis
        truth = {}
        for oxide in ASSAY_OXIDES:
            raw = r["composition_row"].get(oxide)
            if raw and 0 < float(raw) <= 100:
                truth[oxide] = float(raw)
        rows.append(
            {
                "id": r["measurement_id"],
                "group": group_of[r["measurement_id"]],
                "labels": r["operational_labels"] or {},
                "truth": truth,
                "wave": wave,
                "aggregate": aggregate,
            }
        )
    usable = [r for r in rows if r["aggregate"] is not None]
    for r in usable:
        same = len(r["wave"]) == len(axis) and np.allclose(r["wave"], axis)
        resampled = r["aggregate"] if same else resample(axis, r["wave"], r["aggregate"])
        r["features"] = norm3(axis, resampled)
        r["lines"] = {
            sp: extract_species_line_features(r["wave"], r["aggregate"], sp, unavailable=np.nan)
            for sp in SPECIES_LINES
        }
    return (
        usable,
        axis,
        [
            {"measurement_id": r["id"], "reason": "insufficient_series"}
            for r in rows
            if r["aggregate"] is None
        ]
        + [{"measurement_id": r["measurement_id"], "reason": "source_excluded"} for r in excluded],
    )


def outer_folds(groups: np.ndarray) -> list[tuple[np.ndarray, np.ndarray]]:
    dummy = np.zeros(len(groups))
    return list(GroupKFold(OUTER_FOLDS).split(dummy, dummy, groups))


# --------------------------------------------------------------------------- benchmarks


def detection_benchmark(rows: list[dict], registry=None) -> dict:
    results = {}
    for element, oxide in DETECTION_LABELS.items():
        known = [r for r in rows if r["labels"].get(oxide) in (0, 1)]
        y = np.asarray([r["labels"][oxide] for r in known])
        groups = np.asarray([r["group"] for r in known])
        x = np.asarray([r["features"] for r in known])
        x = x[:, np.isfinite(x).all(axis=0)]
        entry = {"oxide": oxide, "label_rule": "0<wt%<=0.1 negative; >=1 positive"}
        if len(np.unique(y)) == 2 and len(np.unique(groups)) >= OUTER_FOLDS:
            probability = np.full(len(y), np.nan)
            chosen = []
            for fit, test in outer_folds(groups):
                if len(np.unique(y[fit])) < 2:
                    continue
                model, c = fit_logistic(x[fit], y[fit], groups[fit])
                probability[test] = model.predict_proba(x[test])[:, 1]
                chosen.append(c)
            covered = np.isfinite(probability)
            entry["chemcam_logistic"] = {
                **detection_metrics(
                    y[covered], probability[covered] >= 0.5, probability[covered], groups[covered]
                ),
                "threshold": 0.5,
                "selected_c_per_fold": chosen,
            }
        if registry is not None:
            entry["shipped_zero_shot"] = {}
            for model_id in SHIPPED_MODELS:
                try:
                    outputs = [registry.predict(model_id, r["wave"], r["aggregate"]) for r in known]
                except (FileNotFoundError, ValueError) as error:
                    entry["shipped_zero_shot"][model_id] = {
                        "status": "unavailable",
                        "reason": str(error),
                    }
                    continue
                decisions = np.asarray([element in o.detected_elements for o in outputs])
                scores = np.asarray(
                    [
                        next(s["value"] for s in o.scores if s["element"] == element)
                        for o in outputs
                    ],
                    float,
                )
                entry["shipped_zero_shot"][model_id] = detection_metrics(
                    y, decisions, scores, groups
                )
        results[element] = entry
    return results


def assay_benchmark(rows: list[dict]) -> tuple[dict, list[dict]]:
    results, predictions = {}, []
    for oxide in ASSAY_OXIDES:
        subset = [r for r in rows if oxide in r["truth"]]
        y = np.asarray([r["truth"][oxide] for r in subset])
        groups = np.asarray([r["group"] for r in subset])
        if len(np.unique(groups)) < OUTER_FOLDS:
            results[oxide] = {"n": len(y), "status": "too_few_groups"}
            continue
        x = np.asarray([r["features"] for r in subset])
        x = x[:, np.isfinite(x).all(axis=0)]
        estimates = {name: np.full(len(y), np.nan) for name in ("median", "ridge_lines", "pls")}
        components = []
        for fit, test in outer_folds(groups):
            estimates["median"][test] = np.median(y[fit])
            model, k = fit_pls(x[fit], y[fit], groups[fit])
            estimates["pls"][test] = np.clip(model.predict(x[test]).ravel(), 0, 100)
            components.append(k)
            if oxide in SPECIES_LINES:
                # Mirror the shipped v3 model: SiO2 uses every species' line windows.
                context = SILICA_CONTEXT if oxide == "SiO2" else (oxide,)
                alpha = SILICA_ALPHA if oxide == "SiO2" else 1.0
                lines = np.asarray(
                    [np.concatenate([r["lines"][sp] for sp in context]) for r in subset]
                )
                keep = np.isfinite(lines[fit]).all(axis=0)
                usable = np.isfinite(lines[:, keep]).all(axis=1)
                train = fit[usable[fit]]
                held = test[usable[test]]
                if keep.any() and len(train) > 2 and len(held):
                    ridge = make_pipeline(StandardScaler(), Ridge(alpha=alpha))
                    ridge.fit(lines[train][:, keep], y[train])
                    estimates["ridge_lines"][held] = np.clip(
                        ridge.predict(lines[held][:, keep]), 0, 100
                    )
        entry = {"n": len(y), "pls_components_per_fold": components}
        for name, estimate in estimates.items():
            covered = np.isfinite(estimate)
            if covered.any():
                entry[name] = {
                    **regression_metrics(y[covered], estimate[covered], groups[covered]),
                    "coverage": float(covered.mean()),
                }
        both = np.isfinite(estimates["pls"]) & np.isfinite(estimates["ridge_lines"])
        if both.sum() > 2:
            a, b, g = estimates["pls"][both], estimates["ridge_lines"][both], groups[both]
            truth = y[both]

            def delta(index, a=a, b=b, truth=truth):
                return float(
                    np.sqrt(np.mean((a[index] - truth[index]) ** 2))
                    - np.sqrt(np.mean((b[index] - truth[index]) ** 2))
                )

            entry["paired_rmse_pls_minus_ridge"] = {
                "n": int(both.sum()),
                "delta": delta(np.arange(both.sum())),
                "ci95": group_bootstrap(g, delta),
            }
        results[oxide] = entry
        for i, r in enumerate(subset):
            predictions.append(
                {
                    "measurement_id": r["id"],
                    "oxide": oxide,
                    "truth": float(y[i]),
                    **{
                        name: (float(v[i]) if np.isfinite(v[i]) else None)
                        for name, v in estimates.items()
                    },
                }
            )
    return results, predictions


def default_registry(root: Path):
    from spectralab_ml.config import load_project_config, load_reference_catalog
    from spectralab_ml.inference.predictor import ModelRegistry
    from spectralab_ml.preprocessing.pipeline import SpectrumPreprocessor

    project = load_project_config(root / "ml" / "configs" / "project.yaml")
    catalog = load_reference_catalog(project)
    preprocessor = SpectrumPreprocessor(
        project.wavelength_start_nm, project.wavelength_end_nm, project.model_step_nm
    )
    return ModelRegistry(
        root / "artifacts" / "models",
        catalog,
        project.elements,
        preprocessor,
        ion_stage=project.ion_stage,
    )


def run(root: Path | None = None, output_dir: Path | None = None) -> dict:
    root = root or repository_root()
    rows, axis, skipped = load_standards(root)
    groups = sorted({r["group"] for r in rows})
    detection = detection_benchmark(rows, default_registry(root))
    assay, predictions = assay_benchmark(rows)
    summary = {
        "scope": "measured_development_grouped_cv",
        "not_independent_final": True,
        "instrument": "chemcam-lanl-testbed",
        "seed": SEED,
        "outer_folds": OUTER_FOLDS,
        "inner_folds": INNER_FOLDS,
        "bootstrap_rounds": BOOTSTRAP,
        "standards": len(rows),
        "groups": len(groups),
        "skipped": skipped,
        "spectral_points": len(axis),
        "representation": "median of accepted shots 6..N, norm3 per spectrometer range",
        "detection": detection,
        "assay": assay,
    }
    out = output_dir or root / "reports" / "chemcam_cv_v1"
    out.mkdir(parents=True, exist_ok=True)
    write_json(out / "summary.json", summary)
    with (out / "assay_predictions.csv").open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(predictions[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(predictions)
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path)
    args = parser.parse_args()
    result = run(output_dir=args.output_dir)
    print(json.dumps({k: result[k] for k in ("standards", "groups", "skipped")}, indent=2))
