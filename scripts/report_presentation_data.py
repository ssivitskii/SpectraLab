"""Data behind the presentation slides about the spectra and the training of the models.

Nothing is fitted for use here: the spectra are thinned out for drawing, and the choice of the
number of PLS components for MgO is replayed exactly as chemcam_assay_v4 makes it.
"""

from __future__ import annotations

import base64
import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from sklearn.cross_decomposition import PLSRegression
from sklearn.model_selection import GroupKFold
from spectralab_ml.config import load_project_config, load_reference_catalog, repository_root
from spectralab_ml.data.chemcam_measurements import read_chemcam_ccs_shots
from spectralab_ml.data.shot_series import aggregate_shot_series
from spectralab_ml.datasets import build_demo_dataset
from spectralab_ml.evaluation.chemcam_assay_v4 import load_rows
from spectralab_ml.evaluation.chemcam_cv_benchmark import INNER_FOLDS, PLS_COMPONENTS
from spectralab_ml.evaluation.real_pipeline_benchmark import digest, write_json
from spectralab_ml.models.quantitative import norm3_on_axis
from spectralab_ml.preprocessing import SpectrumPreprocessor
from spectralab_ml.preprocessing.spectrometer_norm import CHEMCAM_EDGE_ARTIFACT_NM, norm3

OUTPUT = Path("reports/presentation_data_v1/summary.json")
INTAKE = Path("data/reference/chemcam_adaptation_intake.json")
COLUMNS = 420
# Two edge pixels of the detector, far brighter than any line; the pictures leave them out.
EDGE = 2
OXIDE = "MgO"
# A dolomite from the training part of the composition model.
EXAMPLE = "srm88b"
EXAMPLE_LINE_NM = 393.48
COMPUTED_EXAMPLE = {"H", "Na", "Fe"}


def thin(nm: np.ndarray, spectra: np.ndarray, columns: int = COLUMNS) -> tuple[list, np.ndarray]:
    """The highest value in every column of an even grid; NaN where nothing is measured."""
    edges = np.linspace(nm[0], nm[-1], columns + 1)
    place = np.clip(np.searchsorted(edges, nm, side="right") - 1, 0, columns - 1)
    result = np.full((len(spectra), columns), np.nan)
    for column in np.unique(place):
        result[:, column] = spectra[:, place == column].max(axis=1)
    return [round(float(edges[0]), 3), round(float(edges[-1]), 3)], result


def packed(values: np.ndarray, top: float) -> str:
    """One byte for a value: square root of the brightness, 0 where nothing is measured."""
    height = np.sqrt(np.clip(values / top, 0, 1))
    return base64.b64encode(np.nan_to_num(1 + 254 * height).astype(np.uint8).tobytes()).decode()


def without_edge(axis: np.ndarray, spectrum: np.ndarray) -> np.ndarray:
    return norm3(axis, spectrum, exclude=CHEMCAM_EDGE_ARTIFACT_NM)[EDGE:]


def later_spectrum(task: tuple[Path, dict, np.ndarray]) -> np.ndarray:
    root, record, axis = task
    wave, shots, _ = read_chemcam_ccs_shots(
        root / record["local_relative_path"], record["input_sha256"]
    )
    # A shot check that leaves too few shots gives no spectrum; the picture keeps such a row empty.
    median = aggregate_shot_series(wave, shots[5:]).intensity
    return np.full(len(axis), np.nan) if median is None else norm3_on_axis(axis, wave, median)


def measured_picture(records: list[dict], spectra: dict[str, np.ndarray], axis: np.ndarray) -> dict:
    def content(record: dict) -> float:
        text = record["composition_row"].get("CaO")
        return float(text) if text and float(text) > 0 else float("nan")

    known = sorted((r for r in records if np.isfinite(content(r))), key=content)
    # Calcium grows downwards; the samples without a number stay out of the way at the top.
    ordered = [r for r in records if not np.isfinite(content(r))] + known
    ends, picture = thin(
        axis[EDGE:],
        np.asarray([without_edge(axis, spectra[r["measurement_id"]]) for r in ordered]),
    )
    return {
        "range_nm": ends,
        "columns": COLUMNS,
        "names": [r["composition_row"]["Target"] for r in ordered],
        "cao": [None if np.isnan(content(r)) else content(r) for r in ordered],
        "rows": packed(picture, float(np.nanquantile(picture, 0.99))),
    }


def training_example(root: Path, record: dict, axis: np.ndarray, spectrum: np.ndarray) -> dict:
    text = (root / record["local_relative_path"]).read_text().splitlines()
    lines = [line.split(",") for line in text if line[:1].isdigit()]
    nearest = int(np.argmin([abs(float(line[0]) - EXAMPLE_LINE_NM) for line in lines]))
    ends, curve = thin(axis[EDGE:], without_edge(axis, spectrum)[None], 700)
    return {
        "name": record["composition_row"]["Target"],
        "filename": record["filename"],
        "measured_on": record["session_id"].removeprefix("chemcam-testbed-"),
        "composition": {
            oxide: float(record["composition_row"][oxide])
            for oxide in ("SiO2", "TiO2", "Al2O3", "FeOT", "MgO", "CaO")
        },
        "file_rows": [
            [cell.strip() for cell in line[:4]] for line in lines[nearest - 2 : nearest + 3]
        ],
        "file_row_count": len(lines),
        "range_nm": ends,
        "curve": packed(curve, float(np.nanmax(curve))),
    }


def fold_predictions(task: tuple[np.ndarray, np.ndarray, np.ndarray, int]) -> dict:
    x, y, groups, components = task
    held_out, errors, own = np.empty(len(y)), [], []

    def rmse(model: PLSRegression, part: np.ndarray) -> float:
        return float(
            np.sqrt(np.mean((np.clip(model.predict(x[part]).ravel(), 0, 100) - y[part]) ** 2))
        )

    for fit, held in GroupKFold(INNER_FOLDS).split(x, y, groups):
        model = PLSRegression(n_components=components, scale=False).fit(x[fit], y[fit])
        held_out[held] = np.clip(model.predict(x[held]).ravel(), 0, 100)
        errors.append(rmse(model, held))
        own.append(rmse(model, fit))
    return {
        "components": components,
        "rmse_held_out": round(float(np.mean(errors)), 3),
        "rmse_own": round(float(np.mean(own)), 3),
        "held_out": [round(float(value), 2) for value in held_out],
    }


def training_path(rows: list[dict], pool: ProcessPoolExecutor) -> dict:
    fit = [r for r in rows if r["split"] == "fit" and OXIDE in r["truth"]]
    x = np.asarray([r["x"] for r in fit])
    y = np.asarray([r["truth"][OXIDE] for r in fit])
    groups = np.asarray([r["group"] for r in fit])
    steps = list(pool.map(fold_predictions, [(x, y, groups, k) for k in PLS_COMPONENTS]))
    return {
        "oxide": OXIDE,
        "folds": INNER_FOLDS,
        "truth": [float(value) for value in y],
        "chosen": min(steps, key=lambda step: step["rmse_held_out"])["components"],
        "steps": steps,
    }


def computed_pictures() -> tuple[dict, dict]:
    project = load_project_config()
    catalog = load_reference_catalog(project)
    processor = SpectrumPreprocessor(
        project.wavelength_start_nm, project.wavelength_end_nm, project.model_step_nm
    )
    dataset = build_demo_dataset(
        catalog,
        processor,
        project.elements,
        seed=42,
        base_samples=144,
        variations=2,
        ion_stage=project.ion_stage,
    )
    records = sorted(
        dataset.records,
        key=lambda r: [project.elements.index(e) for e in r["parameters"]["elements"]],
    )
    nm = np.asarray(records[0]["wavelength_nm"])
    intensity = np.asarray([r["intensity"] for r in records])
    ends, picture = thin(nm, intensity / intensity.max(axis=1, keepdims=True))
    everything = {
        "range_nm": ends,
        "columns": COLUMNS,
        "elements": [r["parameters"]["elements"] for r in records],
        "dataset_hash": dataset.dataset_hash,
        "rows": packed(picture, 1.0),
    }
    chosen = next(
        r
        for r in dataset.records
        if set(r["parameters"]["elements"]) == COMPUTED_EXAMPLE
        and r["split"] == "train"
        and r["parameters"]["snr_db"] == 10
    )
    weights = dict(
        zip(
            chosen["parameters"]["elements"], chosen["parameters"]["component_weights"], strict=True
        )
    )
    clean, noisy = np.asarray(chosen["clean_signal"]), np.asarray(chosen["intensity"])
    top = float(noisy.max())
    _, curves = thin(nm, np.stack([clean, noisy]), 900)
    example = {
        "range_nm": ends,
        "snr_db": chosen["parameters"]["snr_db"],
        "fwhm_nm": chosen["parameters"]["instrumental_fwhm_nm"],
        "weights": {element: round(weight, 2) for element, weight in weights.items()},
        "lines": [
            [line.element, line.wavelength_nm, line.relative_intensity * weights[line.element]]
            for line in catalog.for_elements(tuple(weights))
            if ends[0] <= line.wavelength_nm <= ends[1]
        ],
        "clean": [round(float(value) / top, 4) for value in curves[0]],
        "noisy": [round(float(value) / top, 4) for value in curves[1]],
    }
    return everything, example


def main() -> None:
    root = repository_root()
    records = [
        r
        for r in json.loads((root / INTAKE).read_bytes())["records"]
        if r["status"] == "downloaded"
    ]
    with ProcessPoolExecutor(6) as pool:
        computed = pool.submit(computed_pictures)
        rows, axis = load_rows(root)
        spectra = {r["id"]: r["x"] for r in rows}
        later = [r for r in records if r["role"] == "test"]
        spectra |= zip(
            (r["measurement_id"] for r in later),
            pool.map(later_spectrum, [(root, r, axis) for r in later]),
            strict=True,
        )
        training = training_path(rows, pool)
        everything, example = computed.result()
    chosen = next(r for r in records if r["folder"] == EXAMPLE)
    if next(r["split"] for r in rows if r["id"] == chosen["measurement_id"]) != "fit":
        raise ValueError("The training example must come from the training part")
    (root / OUTPUT).parent.mkdir(parents=True, exist_ok=True)
    write_json(
        root / OUTPUT,
        {
            "note": "Pictures and replayed tuning for the presentation; no model is changed.",
            "intake_sha256": digest(root / INTAKE),
            "measured": measured_picture(records, spectra, axis),
            "computed": everything,
            "example": training_example(root, chosen, axis, spectra[chosen["measurement_id"]]),
            "computed_example": example,
            "training": training,
        },
    )


if __name__ == "__main__":
    main()
