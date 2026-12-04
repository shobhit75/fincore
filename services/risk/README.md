# FinCore Risk Analytics Service

This is the separate Python/FastAPI service for Assessments 05 and 06. It provides strict decimal-string validation and deterministic, explainable risk signals for synthetic transfer features.

It is an internal advisory service. It does not connect to MySQL, write ledger entries, move money, or autonomously block actual payments. The Node API must authenticate to it server-to-server, persist the result and apply an explicitly documented workflow before using a score in any transfer decision.

## Local run

Use Python 3.12 or newer:

```bash
cd services/risk
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
python -m pip install -r requirements-dev.txt
```

Set the internal shared key in the current shell:

```bash
# macOS/Linux
export RISK_SERVICE_API_KEY='replace-with-a-long-random-local-secret'
export RISK_RULESET_VERSION='heuristics-1.0.0'
```

```powershell
# Windows PowerShell
$env:RISK_SERVICE_API_KEY = 'replace-with-a-long-random-local-secret'
$env:RISK_RULESET_VERSION = 'heuristics-1.0.0'
```

Start the service:

```bash
uvicorn app.main:app --app-dir services/risk --host 127.0.0.1 --port 8000
```

Interactive OpenAPI documentation: http://127.0.0.1:8000/docs

## Endpoints

- `GET /healthz`: liveness probe.
- `GET /readyz`: readiness probe; returns 503 until the internal key is configured.
- `POST /internal/v1/risk/score`: authenticated advisory assessment.

The score route requires `Authorization: Bearer <RISK_SERVICE_API_KEY>`. The key is server-side only and must never be put in a browser bundle.

Example request:

```json
{
  "customer_reference": "customer_test_001",
  "transfer_reference": "transfer_test_001",
  "amount": "2500.00",
  "currency": "INR",
  "transaction_count_10m": 8,
  "transaction_count_24h": 25,
  "failed_attempts_1h": 0,
  "is_new_beneficiary": true
}
```

Money crosses the JSON boundary as a decimal string. JSON numbers, exponent notation, NaN, Infinity, zero, negative amounts and more than four fractional digits are rejected.

## Initial deterministic rule set

| Signal | Points |
|---|---:|
| At least 5 transfers in 10 minutes | 30 |
| At least 10 transfers in 10 minutes | 45 instead |
| At least 20 transfers in 24 hours | 15 |
| At least 30 transfers in 24 hours | 25 instead |
| At least 3 failed attempts in one hour | 15 |
| At least 5 failed attempts in one hour | 25 instead |
| New beneficiary | 10 |
| Amount at least INR 50,000 | 20 |

The score is capped at 100. Scores below 30 are `APPROVE`, 30–69 are `REVIEW`, and 70 or more are `DECLINE`. The response includes reason codes, points and a ruleset version. These are demonstration heuristics, not calibrated fraud detection or validated risk probabilities.

## Tests

```bash
python -m pytest -q
```

All records and references must be synthetic. This service is part of an educational simulation, not production financial infrastructure or regulatory approval.
