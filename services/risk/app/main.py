from __future__ import annotations

import os

from fastapi import Depends, FastAPI, HTTPException, status

from .schemas import RiskScoreRequest, RiskScoreResponse
from .scoring import score_transfer
from .security import require_internal_service_auth

app = FastAPI(
    title="FinCore Risk Analytics",
    version="1.0.0",
    description=(
        "Internal, explainable and advisory risk signals for the FinCore educational "
        "wallet sandbox. This service does not move money or mutate the ledger."
    ),
    docs_url="/docs",
    redoc_url="/redoc",
)


@app.get("/healthz", tags=["health"])
def healthz() -> dict[str, str]:
    """Liveness probe; does not reveal configuration or customer data."""
    return {"status": "ok"}


@app.get("/readyz", tags=["health"])
def readyz() -> dict[str, str]:
    """Readiness probe; fail until the internal service credential is configured."""
    if not os.getenv("RISK_SERVICE_API_KEY", "").strip():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "NOT_READY", "message": "Internal service authentication is not configured"},
        )
    return {"status": "ready"}


@app.post(
    "/internal/v1/risk/score",
    response_model=RiskScoreResponse,
    tags=["risk"],
    dependencies=[Depends(require_internal_service_auth)],
)
def score_risk(request: RiskScoreRequest) -> RiskScoreResponse:
    """Return a deterministic advisory score for a synthetic transfer feature set."""
    return score_transfer(request)
