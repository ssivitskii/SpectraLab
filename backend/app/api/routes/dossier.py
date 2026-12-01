from __future__ import annotations

import functools
import hashlib
import json
from typing import Annotated, Literal

import anyio.to_thread
import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query, Response

from app.api.dependencies import get_services
from app.schemas.api import DossierGenerateRequest, MeasurementDossierResponse
from app.services.container import Services

router = APIRouter(tags=["dossier"])


def _execute_dossier_sync(
    services: Services,
    wave: np.ndarray,
    flux: np.ndarray,
    spectrum_id: str | None,
    transfer_profile_id: str,
    plasma_element: str,
    plasma_fwhm_nm: float,
    quantitative_targets: list[str] | None,
    confidence_level: float,
    medium: str,
    provenance: dict,
) -> dict:
    transfer_res = None
    profile = services.transfer.get_profile(transfer_profile_id)
    if profile is None:
        raise HTTPException(404, detail="Transfer profile not found")
    payload = json.dumps(profile.to_dict(), indent=2, ensure_ascii=False).encode()
    provenance["transfer_sha256"] = hashlib.sha256(payload).hexdigest()
    provenance["transfer_qualification"] = profile.metadata.get("qualification", profile.method)
    if transfer_profile_id != "identity":
        transfer_res = profile.apply(wave, flux, medium=medium)
        wave, flux = transfer_res.wavelength_nm, transfer_res.intensity
        medium = "vacuum"
    provenance["processed_medium"] = medium

    return services.dossier.generate_dossier(
        wave,
        flux,
        spectrum_id=spectrum_id,
        transfer_profile_id=transfer_profile_id,
        plasma_element=plasma_element,
        plasma_fwhm_nm=plasma_fwhm_nm,
        quantitative_targets=quantitative_targets,
        confidence_level=confidence_level,
        medium=medium,
        transfer_result=transfer_res,
        provenance=provenance,
    )


@router.post("/dossier/generate", response_model=MeasurementDossierResponse)
async def generate_dossier(
    request: DossierGenerateRequest,
    services: Annotated[Services, Depends(get_services)],
) -> dict:
    provenance = {"transfer_profile_id": request.transfer_profile_id}
    spectrum_id = None
    if request.series_id:
        if (
            request.spectrum_id
            or request.wavelength_nm is not None
            or request.intensity is not None
        ):
            raise HTTPException(422, detail="Select a single dossier input")
        receipt = services.series.get(request.series_id)
        aggregate = services.series.aggregate(receipt)
        if aggregate is None:
            raise HTTPException(422, detail="Series has no accepted aggregate")
        wave, flux = aggregate.T
        measurement = receipt["measurement"]
        medium = measurement["axis"]["medium"]
        provenance.update(
            series_id=request.series_id,
            input_sha256=measurement["input_sha256"],
            aggregate_sha256=receipt["outputs"]["aggregate.csv"]["sha256"],
            measurement_id=measurement["measurement_id"],
            physical_sample_id=measurement["physical_sample_id"],
            family_id=measurement["family_id"],
            session_id=measurement["session_id"],
            instrument_id=measurement["instrument_id"],
            metadata_sha256=receipt["metadata_sha256"],
            discarded_shot_numbers=receipt["discarded_shot_numbers"],
            rejected_shots=[
                {"shot_number": shot["shot_number"], "reasons": shot["reasons"]}
                for shot in receipt["shots"]
                if shot["status"] != "accepted"
            ],
            accepted_shot_numbers=receipt["accepted_shot_numbers"],
        )
    elif request.spectrum_id:
        stored = services.spectra.get(request.spectrum_id)
        if not stored:
            raise HTTPException(404, detail="Spectrum not found")
        wave = np.asarray(stored["wavelength_nm"], dtype=float)
        flux = np.asarray(stored["intensity"], dtype=float)
        medium = stored["parameters"].get("wavelength_medium", "vacuum")
        spectrum_id = request.spectrum_id
        if original_hash := stored["parameters"].get("original_sha256"):
            provenance["input_sha256"] = original_hash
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
        spectrum_id = None
    else:
        raise HTTPException(
            422,
            detail="Either 'spectrum_id' or both 'wavelength_nm' and 'intensity' must be provided",
        )

    provenance["input_medium"] = medium
    provenance.setdefault(
        "input_sha256",
        hashlib.sha256(
            np.asarray(wave, dtype="<f8").tobytes() + np.asarray(flux, dtype="<f8").tobytes()
        ).hexdigest(),
    )
    fn = functools.partial(
        _execute_dossier_sync,
        services=services,
        provenance=provenance,
        wave=wave,
        flux=flux,
        spectrum_id=spectrum_id,
        transfer_profile_id=request.transfer_profile_id,
        plasma_element=request.plasma_element,
        plasma_fwhm_nm=request.plasma_fwhm_nm,
        quantitative_targets=request.quantitative_targets,
        confidence_level=request.confidence_level,
        medium=medium,
    )
    return await anyio.to_thread.run_sync(fn)


@router.get("/dossier/{dossier_id}", response_model=MeasurementDossierResponse)
async def get_dossier(
    dossier_id: str,
    services: Annotated[Services, Depends(get_services)],
) -> dict:
    dossier = services.dossier.get(dossier_id)
    if not dossier:
        raise HTTPException(404, detail=f"Dossier '{dossier_id}' not found")
    return dossier


@router.get("/dossier/{dossier_id}/download")
async def download_dossier(
    dossier_id: str,
    services: Annotated[Services, Depends(get_services)],
    format: Literal["json", "html", "csv"] = Query(default="json"),
) -> Response:
    dossier = services.dossier.get(dossier_id)
    if not dossier:
        raise HTTPException(404, detail=f"Dossier '{dossier_id}' not found")

    if format == "json":
        content = json.dumps(dossier, ensure_ascii=False, indent=2)
        return Response(
            content=content,
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{dossier_id}.json"'},
        )
    elif format == "html":
        content = services.dossier.render_html(dossier)
        return Response(
            content=content,
            media_type="text/html; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{dossier_id}.html"'},
        )
    elif format == "csv":
        content = services.dossier.render_csv(dossier)
        return Response(
            content=content,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{dossier_id}_lines.csv"'},
        )
    raise HTTPException(400, detail="Unsupported download format")
