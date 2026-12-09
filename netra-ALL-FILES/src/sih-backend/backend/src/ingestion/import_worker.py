"""Trusted server-side executor for private Supabase Storage import jobs.

Never expose this worker's service-role client or database credentials to a browser.
It treats a source registration as authoritative and attaches its provenance to each
accepted record before writing it.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from src.ingestion.import_service import import_records, parse_dataset


ENTITY_TABLES = {
    "person": "persons", "organization": "organizations", "vehicle": "vehicles",
    "location": "locations", "case": "cases", "event": "events",
    "ncrb_court_disposal_statistics": "ncrb_court_disposal_statistics",
}
TABLE_COLUMNS = {
    "persons": {"full_name", "aliases", "gender", "date_of_birth", "nationality", "occupation"},
    "organizations": {"organization_name", "organization_type", "registration_number", "location_id"},
    "vehicles": {"registration_number", "vehicle_type", "manufacturer", "model", "color", "owner_person_id"},
    "locations": {"location_name", "address", "city", "district", "state", "country", "latitude", "longitude", "location_type"},
    "cases": {"case_number", "fir_number", "case_title", "crime_type", "crime_category", "description", "police_station", "district", "state", "incident_date", "registration_date", "status", "court"},
    "events": {"event_type", "event_name", "description", "event_date", "start_time", "end_time", "location_id"},
    "ncrb_court_disposal_statistics": {"year", "state", "crime_head", "pending_previous_year", "sent_for_trial", "total_cases_for_trial", "cases_abated", "cases_withdrawn", "cases_compounded", "cases_plea_bargaining", "cases_quashed", "disposed_without_trial", "stayed_record_room", "convicted_previous_year", "convicted_current_year", "convicted_total", "discharged", "acquitted", "trials_completed", "disposed_by_courts", "pending_end_year", "conviction_rate", "pendency_percentage"},
}


class ImportWorker:
    def __init__(self, service_client: Any) -> None:
        self.client = service_client

    def process(self, *, job_id: str, storage_path: str, entity_type: str) -> dict[str, Any]:
        """Process a single pending job and return only job metadata/counts.

        ``entity_type`` must be selected by an administrator or a reviewed mapping,
        not inferred from people-like columns in an aggregate dataset.
        """
        table = ENTITY_TABLES.get(entity_type)
        if not table:
            raise ValueError("Unsupported entity type")
        job_response = self.client.table("data_import_jobs").select("id,filename,status,source_id,data_sources(source_name,source_url,data_class)").eq("id", job_id).single().execute()
        job = job_response.data
        if not job or job["status"] not in {"pending", "partially_completed"}:
            raise ValueError("Import job does not exist or is not processable")
        source = job.get("data_sources") or {}
        if not source.get("source_name") or not source.get("source_url") or not source.get("data_class"):
            raise ValueError("Import source has incomplete provenance")
        if source["data_class"] == "AGGREGATE_STATISTICS" and table != "ncrb_court_disposal_statistics":
            raise ValueError("Aggregate sources may only import into aggregate statistics tables")
        if source["data_class"] != "AGGREGATE_STATISTICS" and table == "ncrb_court_disposal_statistics":
            raise ValueError("NCRB aggregate table requires an aggregate source")

        started_at = datetime.now(timezone.utc).isoformat()
        self.client.table("data_import_jobs").update({"status": "processing", "started_at": started_at}).eq("id", job_id).execute()
        try:
            blob = self.client.storage.from_("dataset-imports").download(storage_path)
            rows = parse_dataset(job["filename"], blob)
            result = import_records(rows, provenance={"source_id": job["source_id"], "source_name": source["source_name"], "source_url": source["source_url"], "data_class": source["data_class"]})
            if result.records:
                # original_record is preserved verbatim for traceability.  The database
                # permits NULL for source fields only in old migration history; the worker
                # always supplies every field.
                source_columns = {"source_id", "source_name", "source_url"}
                records = [{**{key: value for key, value in record.items() if key in TABLE_COLUMNS[table] | source_columns}, "original_record": record["__original_record"]} for record in result.records]
                self.client.table(table).insert(records).execute()
            counts = result.job_counts()
            status = "completed" if not counts["failed_rows"] else "partially_completed"
            self.client.table("data_import_jobs").update({**counts, "status": status, "completed_at": datetime.now(timezone.utc).isoformat(), "error_log": result.invalid_rows}).eq("id", job_id).execute()
            return {"job_id": job_id, "status": status, **counts}
        except Exception as exc:
            self.client.table("data_import_jobs").update({"status": "failed", "completed_at": datetime.now(timezone.utc).isoformat(), "error_log": [{"message": str(exc)}]}).eq("id", job_id).execute()
            raise
