from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
API_KEY = "test-risk-service-key"


def valid_payload(**overrides: object) -> dict[str, object]:
    data: dict[str, object] = {
        "customer_reference": "customer_test_001",
        "transfer_reference": "transfer_test_001",
        "amount": "2500.00",
        "currency": "INR",
        "transaction_count_10m": 2,
        "transaction_count_24h": 4,
        "failed_attempts_1h": 0,
        "is_new_beneficiary": False,
    }
    data.update(overrides)
    return data


def auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {API_KEY}"}


def test_health_and_readiness(monkeypatch) -> None:
    monkeypatch.delenv("RISK_SERVICE_API_KEY", raising=False)
    assert client.get("/healthz").status_code == 200
    assert client.get("/readyz").status_code == 503
    monkeypatch.setenv("RISK_SERVICE_API_KEY", API_KEY)
    assert client.get("/readyz").json() == {"status": "ready"}


def test_requires_internal_service_token(monkeypatch) -> None:
    monkeypatch.setenv("RISK_SERVICE_API_KEY", API_KEY)
    assert client.post("/internal/v1/risk/score", json=valid_payload()).status_code == 401
    assert client.post(
        "/internal/v1/risk/score",
        json=valid_payload(),
        headers={"Authorization": "Bearer wrong-token"},
    ).status_code == 401


def test_fails_closed_when_internal_token_is_not_configured(monkeypatch) -> None:
    monkeypatch.delenv("RISK_SERVICE_API_KEY", raising=False)
    response = client.post(
        "/internal/v1/risk/score",
        json=valid_payload(),
        headers=auth_headers(),
    )
    assert response.status_code == 503


def test_low_risk_transfer_is_approved_and_decimal_string_is_preserved(monkeypatch) -> None:
    monkeypatch.setenv("RISK_SERVICE_API_KEY", API_KEY)
    response = client.post(
        "/internal/v1/risk/score",
        json=valid_payload(amount="0.10"),
        headers=auth_headers(),
    )
    assert response.status_code == 200
    body = response.json()
    assert body["score"] == 0
    assert body["decision"] == "APPROVE"
    assert body["amount"] == "0.10"
    assert body["is_advisory"] is True
    assert body["reasons"] == []


def test_risk_score_is_explainable_deterministic_and_capped(monkeypatch) -> None:
    monkeypatch.setenv("RISK_SERVICE_API_KEY", API_KEY)
    payload = valid_payload(
        amount="50000.00",
        transaction_count_10m=10,
        transaction_count_24h=30,
        failed_attempts_1h=5,
        is_new_beneficiary=True,
    )
    first = client.post("/internal/v1/risk/score", json=payload, headers=auth_headers())
    second = client.post("/internal/v1/risk/score", json=payload, headers=auth_headers())
    assert first.status_code == 200
    assert second.status_code == 200
    body = first.json()
    assert body == second.json()
    assert body["score"] == 100
    assert body["decision"] == "DECLINE"
    assert {item["code"] for item in body["reasons"]} == {
        "EXTREME_TRANSACTION_VELOCITY",
        "EXTREME_DAILY_ACTIVITY",
        "REPEATED_RECENT_FAILURES",
        "NEW_BENEFICIARY",
        "HIGH_VALUE_TRANSFER",
    }


def test_medium_risk_requires_review(monkeypatch) -> None:
    monkeypatch.setenv("RISK_SERVICE_API_KEY", API_KEY)
    response = client.post(
        "/internal/v1/risk/score",
        json=valid_payload(transaction_count_10m=5, transaction_count_24h=8),
        headers=auth_headers(),
    )
    assert response.status_code == 200
    assert response.json()["score"] == 30
    assert response.json()["decision"] == "REVIEW"


def test_rejects_numeric_amount_and_invalid_decimal_values(monkeypatch) -> None:
    monkeypatch.setenv("RISK_SERVICE_API_KEY", API_KEY)
    for amount in [2500.0, 0, -1, "0", "NaN", "Infinity", "1.12345", "1e3", ""]:
        response = client.post(
            "/internal/v1/risk/score",
            json=valid_payload(amount=amount),
            headers=auth_headers(),
        )
        assert response.status_code == 422, amount


def test_rejects_unknown_fields_and_inconsistent_velocity_counts(monkeypatch) -> None:
    monkeypatch.setenv("RISK_SERVICE_API_KEY", API_KEY)
    assert client.post(
        "/internal/v1/risk/score",
        json=valid_payload(owner_user_id=123),
        headers=auth_headers(),
    ).status_code == 422
    assert client.post(
        "/internal/v1/risk/score",
        json=valid_payload(transaction_count_10m=5, transaction_count_24h=4),
        headers=auth_headers(),
    ).status_code == 422
