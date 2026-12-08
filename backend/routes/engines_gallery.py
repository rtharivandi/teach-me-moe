"""Engines (Net-san's interactive pictures): the gallery list, improving one on request, repairing
one that crashed in the browser, and deleting. Writing the code: engine_builder.py."""
from __future__ import annotations

import threading

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from visuals import engines
from visuals.engine_builder import improve_engine, repair_engine

router = APIRouter()

REPAIR_LOCKS: dict = {}  # engine name -> lock, so several broken frames cause one repair


def _engine_or_404(name: str) -> dict:
    engine = engines.load(name)
    if not engine:
        raise HTTPException(404, "That engine no longer exists.")
    return engine


@router.get("/api/engines")
def list_engines(code: int = 0):
    usage = engines.usage_counts()
    return [{**engines.summary(engine, with_code=bool(code)), "used_in": usage.get(engine["name"], 0)}
            for engine in engines.all_engines()]


class RepairRequest(BaseModel):
    error: str = Field(min_length=1, max_length=4000)


@router.post("/api/engines/{name}/repair")
def repair_engine_endpoint(name: str, request: RepairRequest):
    with REPAIR_LOCKS.setdefault(name, threading.Lock()):
        engine = _engine_or_404(name)
        try:
            fixed = repair_engine(engine, request.error)
        except Exception as error:
            raise HTTPException(502, f"Net-san could not fix the engine: {error}")
        engine.update(code=fixed["code"], libraries=engines.safe_libraries(fixed["libraries"]))
        return engines.summary(engines.save(engine), with_code=True)


class ImproveRequest(BaseModel):
    feedback: str = Field(min_length=3, max_length=1000)


@router.post("/api/engines/{name}/improve")
def improve_engine_endpoint(name: str, request: ImproveRequest):
    engine = _engine_or_404(name)
    try:
        improved = improve_engine(engine, request.feedback.strip())
    except Exception as error:
        raise HTTPException(502, f"Net-san could not improve the engine: {error}")
    engine.update(code=improved["code"], libraries=engines.safe_libraries(improved["libraries"]))
    return engines.summary(engines.save(engine), with_code=True)


@router.delete("/api/engines/{name}")
def delete_engine_endpoint(name: str):
    engines.delete(name)
    return {"ok": True}
