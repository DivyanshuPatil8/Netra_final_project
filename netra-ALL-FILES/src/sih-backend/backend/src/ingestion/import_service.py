"""Dataset parsing and validation; persistence is intentionally delegated to Supabase."""
from __future__ import annotations

import csv
import hashlib
import io
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

from src.ingestion.dataset_validator import detect_columns, normalize_header, validate_record
from src.normalization.normalizer import normalize_entity_record


@dataclass
class ImportResult:
    records: list[dict[str, Any]] = field(default_factory=list)
    invalid_rows: list[dict[str, Any]] = field(default_factory=list)
    duplicate_rows: int = 0
    columns: set[str] = field(default_factory=set)

    def job_counts(self) -> dict[str, int]:
        return {"total_rows": len(self.records) + len(self.invalid_rows) + self.duplicate_rows, "successful_rows": len(self.records), "failed_rows": len(self.invalid_rows), "duplicate_rows": self.duplicate_rows}


# Keys are normalized headings; values are approved database fields.  Unknown input
# values remain in original_record only and are never blindly sent as table columns.
COLUMN_ALIASES = {
    "name": "full_name", "person_name": "full_name", "full_name": "full_name",
    "case_no": "case_number", "case_number": "case_number", "fir_no": "fir_number", "fir_number": "fir_number",
    "crime_head": "crime_head", "crime_type": "crime_type", "crime_category": "crime_category",
    "state_ut": "state", "state": "state", "district": "district", "city": "city", "year": "year",
    "cases_pending_trial_from_previous_year": "pending_previous_year",
    "cases_sent_for_trial_during_the_year": "sent_for_trial",
    "total_cases_for_trial": "total_cases_for_trial", "cases_abated_by_court": "cases_abated",
    "cases_withdrawn_from_prosecution": "cases_withdrawn", "cases_compounded_or_compromised": "cases_compounded",
    "cases_disposed_by_plea_bargaining": "cases_plea_bargaining", "cases_quashed": "cases_quashed",
    "cases_disposed_without_trial": "disposed_without_trial", "cases_stayed_or_sent_to_record_room": "stayed_record_room",
    "cases_convicted": "convicted_total", "cases_discharged": "discharged", "cases_acquitted": "acquitted",
    "trials_completed": "trials_completed", "cases_disposed_by_courts": "disposed_by_courts",
    "cases_pending_trial_at_end_of_year": "pending_end_year", "conviction_rate": "conviction_rate", "pendency_percentage": "pendency_percentage",
}


def map_record_columns(record: dict[str, Any]) -> dict[str, Any]:
    """Map reviewed common headings to canonical names; retain unknown headings."""
    mapped: dict[str, Any] = {}
    for key, value in record.items():
        canonical = COLUMN_ALIASES.get(normalize_header(key), key)
        # Prefer an explicit canonical header over a later synonymous heading.
        if canonical not in mapped or normalize_header(key) == canonical:
            mapped[canonical] = value
    return mapped


def parse_dataset(filename: str, payload: bytes) -> list[dict[str, Any]]:
    suffix = Path(filename).suffix.lower()
    if suffix == ".csv":
        return list(csv.DictReader(io.StringIO(payload.decode("utf-8-sig"))))
    if suffix == ".json":
        decoded = json.loads(payload.decode("utf-8"))
        if isinstance(decoded, list) and all(isinstance(row, dict) for row in decoded):
            return decoded
        raise ValueError("JSON import must be an array of objects")
    if suffix == ".xlsx":
        try:
            import openpyxl
        except ImportError as exc:
            raise RuntimeError("XLSX support requires openpyxl") from exc
        workbook = openpyxl.load_workbook(io.BytesIO(payload), read_only=True, data_only=True)
        worksheet = workbook.active
        rows = worksheet.iter_rows(values_only=True)
        headers = [str(value).strip() if value is not None else "" for value in next(rows, ())]
        return [dict(zip(headers, row)) for row in rows]
    raise ValueError("Only CSV, JSON, and XLSX files are supported")


def import_records(rows: Iterable[dict[str, Any]], *, provenance: dict[str, Any]) -> ImportResult:
    result = ImportResult()
    seen: set[str] = set()
    for row_number, raw in enumerate(rows, start=1):
        record = normalize_entity_record({**map_record_columns(raw), **provenance})
        record["__original_record"] = dict(raw)
        result.columns.update(detect_columns(list(raw)))
        verdict = validate_record(record)
        if not verdict["ok"]:
            result.invalid_rows.append({"row": row_number, "errors": verdict["errors"]})
            continue
        fingerprint = hashlib.sha256(json.dumps(record, sort_keys=True, default=str, separators=(",", ":")).encode()).hexdigest()
        if fingerprint in seen:
            result.duplicate_rows += 1
            continue
        seen.add(fingerprint)
        result.records.append(record)
    return result
