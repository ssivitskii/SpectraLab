from __future__ import annotations

from typing import Annotated

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query
from spectralab_ml.evaluation.stress import stressed_spectrum, strongest_line

from app.api.dependencies import get_services
from app.schemas.api import StressResponse
from app.services.container import Services

router = APIRouter(tags=["prediction"])

SEED = 42
OVERVIEW_BINS = 450
LENS_HALF_WIDTH_NM = 2.5


@router.get("/stress", response_model=StressResponse)
def stress(
    services: Annotated[Services, Depends(get_services)],
    element: Annotated[list[str], Query(min_length=1, max_length=3)],
    shift_nm: Annotated[float, Query(ge=-2, le=2, allow_inf_nan=False)] = 0,
    snr_db: Annotated[float | None, Query(ge=-20, le=60, allow_inf_nan=False)] = None,
) -> dict[str, object]:
    """One known mixture spoiled by noise and a shift, with the answer of every ready model.

    Nothing is stored: the same request always gives the same spectrum.
    """
    project, catalog = services.project, services.catalog
    if len(set(element)) != len(element) or set(element) - set(project.elements):
        raise HTTPException(422, "Elements must be unique and supported by the active project")
    spectrum = stressed_spectrum(
        project, catalog, tuple(element), shift_nm=shift_nm, snr_db=snr_db, seed=SEED
    )
    wavelength, observed = spectrum.wavelength_nm, spectrum.intensity
    scale = float(np.max(spectrum.clean_signal))
    signal = np.round(observed / scale, 4)
    bins = np.array_split(np.arange(len(signal)), OVERVIEW_BINS)
    lenses = []
    for symbol in element:
        line = strongest_line(project, catalog, symbol)
        inside = np.abs(wavelength - line.wavelength_nm) <= LENS_HALF_WIDTH_NM
        lenses.append(
            {
                "element": symbol,
                "line_nm": line.wavelength_nm,
                "reference_nm": [
                    other.wavelength_nm
                    for other in catalog.for_elements((symbol,))
                    if other.ion_stage == project.ion_stage
                    and abs(other.wavelength_nm - line.wavelength_nm) <= LENS_HALF_WIDTH_NM
                ],
                "wavelength_nm": np.round(wavelength[inside], 3).tolist(),
                "intensity": signal[inside].tolist(),
            }
        )
    return {
        "elements": element,
        "shift_nm": shift_nm,
        "snr_db": snr_db,
        "seed": SEED,
        "reference_source": catalog.source_name,
        "overview": {
            "wavelength_nm": [round(float(wavelength[part].mean()), 3) for part in bins],
            "low": [float(signal[part].min()) for part in bins],
            "high": [float(signal[part].max()) for part in bins],
        },
        "lenses": lenses,
        "answers": [
            {
                "model_id": model["model_id"],
                "training_split": model.get("split_hash"),
                "detected": services.registry.predict(
                    model["model_id"], wavelength, observed
                ).detected_elements,
            }
            for model in services.registry.list_models()
            if model["ready"]
        ],
    }
