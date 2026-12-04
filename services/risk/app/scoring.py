from __future__ import annotations

import os
from dataclasses import dataclass
from decimal import Decimal

from .schemas import RiskReason, RiskScoreRequest, RiskScoreResponse

DEFAULT_RULESET_VERSION = "heuristics-1.0.0"


@dataclass(frozen=True)
class Rule:
    code: str
    description: str
    points: int


def rules_for(request: RiskScoreRequest) -> list[Rule]:
    """Return deterministic explainable indicators; no customer PII or ML inference."""
    amount = Decimal(request.amount)
    rules: list[Rule] = []

    if request.transaction_count_10m >= 10:
        rules.append(Rule("EXTREME_TRANSACTION_VELOCITY", "At least 10 transfers in the last 10 minutes", 45))
    elif request.transaction_count_10m >= 5:
        rules.append(Rule("HIGH_TRANSACTION_VELOCITY", "At least 5 transfers in the last 10 minutes", 30))

    if request.transaction_count_24h >= 30:
        rules.append(Rule("EXTREME_DAILY_ACTIVITY", "At least 30 transfers in the last 24 hours", 25))
    elif request.transaction_count_24h >= 20:
        rules.append(Rule("HIGH_DAILY_ACTIVITY", "At least 20 transfers in the last 24 hours", 15))

    if request.failed_attempts_1h >= 5:
        rules.append(Rule("REPEATED_RECENT_FAILURES", "At least 5 failed attempts in the last hour", 25))
    elif request.failed_attempts_1h >= 3:
        rules.append(Rule("RECENT_FAILURES", "At least 3 failed attempts in the last hour", 15))

    if request.is_new_beneficiary:
        rules.append(Rule("NEW_BENEFICIARY", "Destination beneficiary is newly registered", 10))

    if amount >= Decimal("50000.00"):
        rules.append(Rule("HIGH_VALUE_TRANSFER", "Transfer amount is at least INR 50,000", 20))

    return rules


def score_transfer(request: RiskScoreRequest) -> RiskScoreResponse:
    rules = rules_for(request)
    score = min(100, sum(rule.points for rule in rules))

    if score >= 70:
        decision = "DECLINE"
    elif score >= 30:
        decision = "REVIEW"
    else:
        decision = "APPROVE"

    ruleset_version = os.getenv("RISK_RULESET_VERSION", DEFAULT_RULESET_VERSION).strip()
    if not ruleset_version or len(ruleset_version) > 40:
        ruleset_version = DEFAULT_RULESET_VERSION

    return RiskScoreResponse(
        customer_reference=request.customer_reference,
        transfer_reference=request.transfer_reference,
        amount=request.amount,
        currency=request.currency,
        score=score,
        decision=decision,
        reasons=[
            RiskReason(code=rule.code, description=rule.description, points=rule.points)
            for rule in rules
        ],
        ruleset_version=ruleset_version,
        is_advisory=True,
    )
