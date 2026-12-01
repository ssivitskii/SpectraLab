from __future__ import annotations

import functools
from typing import Annotated, Any

import anyio.to_thread
import numpy as np
from fastapi import APIRouter, Depends, HTTPException
from spectralab_ml.models.applicability_space import get_default_applicability_model
from spectralab_ml.models.quantitative import get_default_quantitative_regressor

from app.api.dependencies import get_services
from app.schemas.api import (
    ApplicabilitySpaceRequest,
    ApplicabilitySpaceResponse,
    QuantitativePredictRequest,
    QuantitativeReportResponse,
)
from app.services.container import Services

router = APIRouter(tags=["quantitative"])


def _extract_wave_flux_medium(
    request: Any,
    services: Services,
) -> tuple[np.ndarray, np.ndarray, str]:
    if request.spectrum_id:
        stored = services.spectra.get(request.spectrum_id)
        if not stored:
            raise HTTPException(404, detail="Spectrum not found")
        wave = np.asarray(stored["wavelength_nm"], dtype=float)
        flux = np.asarray(stored["intensity"], dtype=float)
        medium = stored["parameters"].get("wavelength_medium", "vacuum")
    elif request.wavelength_nm is not None and request.intensity is not None:
        if len(request.wavelength_nm) != len(request.intensity):
            raise HTTPException(
                422, detail="wavelength_nm and intensity arrays must match in length"
            )
        if len(request.wavelength_nm) < 10:
            raise HTTPException(422, detail="At least 10 spectrum points required")
        wave = np.asarray(request.wavelength_nm, dtype=float)
        flux = np.asarray(request.intensity, dtype=float)
        medium = request.medium
    else:
        raise HTTPException(
            422,
            detail="Either 'spectrum_id' or both 'wavelength_nm' and 'intensity' must be provided",
        )
    return wave, flux, medium


def _execute_quantitative_sync(
    wave: np.ndarray,
    flux: np.ndarray,
    targets: list[str] | None,
    confidence_level: float,
    medium: str,
) -> dict:
    regressor = get_default_quantitative_regressor()
    report = regressor.predict(
        wave,
        flux,
        targets=targets,
        confidence_level=confidence_level,
        medium=medium,
    )
    return report.to_dict()


def _execute_applicability_space_sync(
    wave: np.ndarray,
    flux: np.ndarray,
    medium: str,
) -> dict:
    model = get_default_applicability_model()
    report = model.analyze(wave, flux, medium=medium)
    return report.to_dict()


@router.post("/quantitative/predict", response_model=QuantitativeReportResponse)
async def predict_quantitative(
    request: QuantitativePredictRequest,
    services: Annotated[Services, Depends(get_services)],
) -> dict:
    wave, flux, medium = _extract_wave_flux_medium(request, services)

    fn = functools.partial(
        _execute_quantitative_sync,
        wave=wave,
        flux=flux,
        targets=request.targets,
        confidence_level=request.confidence_level,
        medium=medium,
    )
    return await anyio.to_thread.run_sync(fn)


@router.post("/quantitative/applicability-space", response_model=ApplicabilitySpaceResponse)
async def get_applicability_space(
    request: ApplicabilitySpaceRequest,
    services: Annotated[Services, Depends(get_services)],
) -> dict:
    wave, flux, medium = _extract_wave_flux_medium(request, services)

    fn = functools.partial(
        _execute_applicability_space_sync,
        wave=wave,
        flux=flux,
        medium=medium,
    )
    return await anyio.to_thread.run_sync(fn)
