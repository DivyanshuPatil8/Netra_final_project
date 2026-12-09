from __future__ import annotations

from src.ingestion.import_service import import_records, parse_dataset


PROVENANCE = {"source_id": "a-source", "source_name": "NCRB", "source_url": "https://data.gov.in/example", "data_class": "REAL_PUBLIC_DATA"}


def test_csv_import_normalizes_and_deduplicates():
    rows = parse_dataset("records.csv", b"full_name,phone_number\n  Ada   Rao ,+91 123 456\n  Ada   Rao ,+91 123 456\n")
    result = import_records(rows, provenance=PROVENANCE)
    assert result.job_counts() == {"total_rows": 2, "successful_rows": 1, "failed_rows": 0, "duplicate_rows": 1}
    assert result.records[0]["full_name"] == "Ada Rao"
    assert result.records[0]["phone_number"] == "91123456"


def test_aggregate_data_cannot_be_person_record():
    result = import_records([{"full_name": "not permitted", "year": 2023}], provenance={**PROVENANCE, "data_class": "AGGREGATE_STATISTICS"})
    assert not result.records
    assert "aggregate statistics" in result.invalid_rows[0]["errors"][0]


def test_bad_file_type_is_rejected():
    try:
        parse_dataset("records.xml", b"<records />")
    except ValueError:
        return
    raise AssertionError("unsupported file type was accepted")


def test_ncrb_headings_map_to_aggregate_columns():
    rows = parse_dataset("ncrb.csv", b"Cases Pending Trial from Previous Year,Conviction Rate\n12,33.3\n")
    result = import_records(rows, provenance={**PROVENANCE, "data_class": "AGGREGATE_STATISTICS"})
    assert result.records[0]["pending_previous_year"] == "12"
    assert result.records[0]["conviction_rate"] == "33.3"
