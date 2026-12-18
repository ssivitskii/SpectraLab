from __future__ import annotations

from typing import Annotated, Literal

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Response

from app.api.dependencies import get_services
from app.schemas.api import (
    PredictArraysRequest,
    PredictByIdRequest,
    PredictionAssemblyResponse,
    PredictionResponse,
    PredictRequest,
)
from app.services.container import Services
from app.services.exports import export_record

router = APIRouter(tags=["prediction"])

# Measured in docs/chemcam_cv_benchmark.md on 127 real ChemCam standards.
MEASURED_SPECTRUM_WARNING = (
    "Спектр не из генератора, а модели распознавания обучены на синтетике. На реальных "
    "спектрах ChemCam при штатных порогах они почти не находят Mg и Fe и могут давать "
    "ложные срабатывания. Для измерений используйте раздел «Измерения» с приборным профилем."
)


@router.post("/predict", response_model=PredictionResponse)
def predict(
    request: PredictRequest, services: Annotated[Services, Depends(get_services)]
) -> dict[str, object]:
    if isinstance(request, PredictByIdRequest):
        stored = services.spectra.get(request.spectrum_id)
        wavelength = stored["wavelength_nm"]
        intensity = stored["intensity"]
    elif isinstance(request, PredictArraysRequest):
        wavelength = request.wavelength_nm
        intensity = request.intensity
        stored = {
            "wavelength_nm": wavelength,
            "intensity": intensity,
            "units": request.units,
            "wavelength_medium": request.wavelength_medium,
        }
    else:  # pragma: no cover - protected by Pydantic discriminator
        raise TypeError("Unsupported prediction input")
    # Deliberately pass only measurement arrays: generator truth and composition metadata
    # in a stored spectrum are never visible to the classifier.
    try:
        result = services.registry.predict(
            request.model_id,
            np.asarray(wavelength, dtype=float),
            np.asarray(intensity, dtype=float),
        )
    except (FileNotFoundError, ImportError) as exc:
        raise HTTPException(
            404,
            {
                "code": "model_unavailable",
                "message": "Model is unavailable; inspect /models for its diagnostic code",
                "details": {"model_id": request.model_id},
            },
        ) from exc
    payload = result.to_dict()
    if stored.get("origin") != "generated":
        payload["warnings"] = [*payload["warnings"], MEASURED_SPECTRUM_WARNING]
    return services.predictions.save(
        {**payload, "reference_metadata": services.catalog.metadata}, stored
    )


@router.get("/predictions/{prediction_id}", response_model=PredictionResponse)
def get_prediction(
    prediction_id: str, services: Annotated[Services, Depends(get_services)]
) -> dict[str, object]:
    return services.predictions.get(prediction_id)


@router.get("/predictions/{prediction_id}/assembly", response_model=PredictionAssemblyResponse)
def get_assembly(
    prediction_id: str, services: Annotated[Services, Depends(get_services)]
) -> dict[str, object]:
    """How a saved NNLS result was built from the element templates."""
    record = services.predictions.get(prediction_id)
    source = record.get("input") or {}
    if "wavelength_nm" not in source or "intensity" not in source:
        raise HTTPException(
            409,
            {
                "code": "input_not_saved",
                "message": "Исходный спектр не сохранён вместе с результатом. "
                "Распознайте спектр заново.",
            },
        )
    assembly = services.registry.assemble(
        record["model_id"],
        np.asarray(source["wavelength_nm"], dtype=float),
        np.asarray(source["intensity"], dtype=float),
    )
    saved = {row["element"]: row["value"] for row in record["scores"]}
    recomputed = {row["element"]: row["score"] for row in assembly["components"]}
    thresholds = {row["element"]: row["threshold"] for row in assembly["components"]}
    # A retrained model or another reference would explain a different result.
    if (
        saved.keys() != recomputed.keys()
        or record["thresholds"] != thresholds
        or not all(
            np.isclose(saved[element], recomputed[element], rtol=1e-6, atol=1e-9)
            for element in saved
        )
    ):
        raise HTTPException(
            409,
            {
                "code": "result_not_reproduced",
                "message": "Модель или справочник изменились: сборка не совпала бы с сохранённым "
                "результатом. Распознайте спектр заново.",
            },
        )
    return {"prediction_id": prediction_id, **assembly}


@router.get("/predictions/{prediction_id}/export")
def export_prediction(
    prediction_id: str,
    services: Annotated[Services, Depends(get_services)],
    format: Literal["json", "csv", "zip"] = "zip",
) -> Response:
    return export_record(
        "prediction", prediction_id, services.predictions.get(prediction_id), format
    )
