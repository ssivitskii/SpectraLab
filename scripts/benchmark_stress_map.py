"""Build the stress map shown on the «Сломай модель» page from the installed models."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from spectralab_ml.config import load_project_config, load_reference_catalog, repository_root
from spectralab_ml.evaluation.stress import stress_map
from spectralab_ml.inference import ModelRegistry
from spectralab_ml.preprocessing import SpectrumPreprocessor

MODELS = (
    "builtin-nnls",
    "baseline-nnls",
    "logistic-ovr",
    "random-forest",
    "line-logistic",
    "line-logistic-robust",
)


def main() -> None:
    root = repository_root()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models", type=Path, default=root / "artifacts/models")
    parser.add_argument(
        "--output", type=Path, default=root / "reports/model_stress_v1/summary.json"
    )
    args = parser.parse_args()
    project = load_project_config()
    catalog = load_reference_catalog(project)
    registry = ModelRegistry(
        args.models,
        catalog,
        project.elements,
        SpectrumPreprocessor(
            project.wavelength_start_nm, project.wavelength_end_nm, project.model_step_nm
        ),
        ion_stage=project.ion_stage,
    )
    missing = [
        model["model_id"]
        for model in registry.list_models()
        if model["model_id"] in MODELS and not model["ready"]
    ]
    if missing:
        parser.error(
            f"Not installed: {', '.join(missing)}. Run `make demo line-model line-model-robust`."
        )
    report = {
        "schema_version": 1,
        "scope": "synthetic stress test; not real-data or independent final validation",
        "reference_source": catalog.source_name,
        "training_splits": {
            model["model_id"]: model.get("split_hash")
            for model in registry.list_models()
            if model["model_id"] in MODELS
        },
        **stress_map(project, catalog, registry, MODELS),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
