from __future__ import annotations

import re
from typing import Any

REQUIRED_SOURCE_FIELDS = ["source_id", "source_name", "source_url"]
ALLOWED_DATA_CLASSES = {"REAL_PUBLIC_DATA", "ANONYMIZED_PUBLIC_DATA", "AGGREGATE_STATISTICS", "USER_UPLOADED_DATA", "DEMO_ONLY"}


def normalize_header(value: Any) -> str:
    """Convert dataset headings to a stable matching key, without guessing data."""
    return re.sub(r"_+", "_", re.sub(r"[^a-z0-9]+", "_", str(value).strip().lower())).strip("_")


def detect_columns(columns: list[str]) -> set[str]:
    return {normalize_header(col) for col in columns if col not in (None, "")}


def validate_record(record: dict[str, Any]) -> dict[str, Any]:
    errors: list[str] = []
    for field in REQUIRED_SOURCE_FIELDS:
        if field not in record or record[field] in (None, ""):
            errors.append(f"Missing required provenance field: {field}")

    if "source_id" in record and record["source_id"] and not isinstance(record["source_id"], str):
        errors.append("source_id must be a string")

    source_url = record.get("source_url")
    if source_url and not (isinstance(source_url, str) and source_url.startswith(("https://", "http://"))):
        errors.append("source_url must be an http(s) URL")
    if record.get("data_class") and record["data_class"] not in ALLOWED_DATA_CLASSES:
        errors.append("data_class is invalid")
    if record.get("data_class") == "AGGREGATE_STATISTICS" and any(key in record for key in ("full_name", "fir_number", "phone_number")):
        errors.append("aggregate statistics cannot be imported as an individual record")

    return {"ok": not errors, "errors": errors}
