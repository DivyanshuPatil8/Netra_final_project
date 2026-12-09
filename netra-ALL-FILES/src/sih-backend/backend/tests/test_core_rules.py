from __future__ import annotations

from src.ingestion.dataset_validator import validate_record, detect_columns
from src.utils.response import success_response, error_response
from src.utils.provenance import ensure_provenance


def test_response_envelope():
    payload = success_response({"ok": True}, {"count": 1})
    assert payload["success"] is True
    assert payload["data"]["ok"] is True
    assert payload["metadata"]["count"] == 1

    error = error_response("VALIDATION_ERROR", "bad input")
    assert error["success"] is False
    assert error["error"]["code"] == "VALIDATION_ERROR"


def test_validate_record_requires_source_provenance():
    valid = validate_record({"name": "A", "source_id": "test-source", "source_name": "NCRB", "source_url": "https://data.gov.in"})
    assert valid["ok"] is True

    invalid = validate_record({"name": "A"})
    assert invalid["ok"] is False
    assert "source_id" in invalid["errors"][0]


def test_detect_columns_handles_csv_like_headers():
    columns = detect_columns(["case_number", "crime_type", "state", "year"])
    assert "case_number" in columns
    assert "crime_type" in columns


def test_aggregate_statistics_are_not_person_records():
    dataset = {"year": 2023, "state": "Maharashtra", "crime_head": "Murder", "pending_previous_year": 100}
    result = ensure_provenance(dataset, data_class="AGGREGATE_STATISTICS")
    assert result["data_class"] == "AGGREGATE_STATISTICS"
    assert "source_id" not in result
