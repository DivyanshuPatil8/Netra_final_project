from __future__ import annotations

import re
from typing import Any


def normalize_name(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return re.sub(r"\s+", " ", text) if text else None


def canonicalize_phone(value: Any) -> str | None:
    if value is None:
        return None
    digits = re.sub(r"\D", "", str(value))
    return digits if digits else None


def normalize_entity_record(record: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(record)
    for field in ("full_name", "organization_name", "location_name", "case_title"):
        if field in normalized:
            normalized[field] = normalize_name(normalized[field])
    if "phone_number" in normalized:
        normalized["phone_number"] = canonicalize_phone(normalized["phone_number"])
    return normalized
