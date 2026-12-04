from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

_MONEY_PATTERN = re.compile(r"^\d{1,16}(?:\.\d{1,4})?$")
_REFERENCE_PATTERN = re.compile(r"^[A-Za-z0-9:_-]{1,80}$")


class RiskScoreRequest(BaseModel):
    """Synthetic, privacy-minimized features for a single transfer assessment."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    customer_reference: str = Field(strict=True, min_length=1, max_length=80)
    transfer_reference: str = Field(strict=True, min_length=1, max_length=80)
    amount: str = Field(
        strict=True,
        min_length=1,
        max_length=32,
        pattern=r"^\d{1,16}(?:\.\d{1,4})?$",
        description="Positive INR decimal string with up to four fractional digits.",
        examples=["2500.00"],
    )
    currency: Literal["INR"] = "INR"
    transaction_count_10m: int = Field(strict=True, ge=0, le=10_000)
    transaction_count_24h: int = Field(strict=True, ge=0, le=100_000)
    failed_attempts_1h: int = Field(strict=True, ge=0, le=10_000)
    is_new_beneficiary: bool = Field(strict=True)

    @field_validator("customer_reference", "transfer_reference")
    @classmethod
    def validate_opaque_reference(cls, value: str) -> str:
        if not _REFERENCE_PATTERN.fullmatch(value):
            raise ValueError("Reference must contain only letters, digits, colon, underscore or hyphen")
        return value

    @field_validator("amount")
    @classmethod
    def validate_decimal_string(cls, value: str) -> str:
        if not _MONEY_PATTERN.fullmatch(value):
            raise ValueError("Amount must be a decimal string with at most four fractional digits")
        try:
            parsed = Decimal(value)
        except InvalidOperation as exc:
            raise ValueError("Amount is not a valid decimal value") from exc
        if not parsed.is_finite() or parsed <= Decimal("0"):
            raise ValueError("Amount must be greater than zero and finite")
        if parsed.as_tuple().exponent < -4:
            raise ValueError("Amount supports at most four fractional digits")
        return value

    @model_validator(mode="after")
    def validate_velocity_window(self) -> "RiskScoreRequest":
        if self.transaction_count_10m > self.transaction_count_24h:
            raise ValueError("10-minute transaction count cannot exceed the 24-hour count")
        return self


class RiskReason(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str
    description: str
    points: int = Field(ge=0, le=100)


class RiskScoreResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    customer_reference: str
    transfer_reference: str
    amount: str
    currency: Literal["INR"]
    score: int = Field(ge=0, le=100)
    decision: Literal["APPROVE", "REVIEW", "DECLINE"]
    reasons: list[RiskReason]
    ruleset_version: str
    is_advisory: Literal[True] = True
