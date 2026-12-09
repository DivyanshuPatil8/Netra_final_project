from __future__ import annotations

from src.ingestion.import_worker import ImportWorker


def test_worker_refuses_aggregate_data_for_person_table():
    worker = ImportWorker(service_client=None)
    try:
        worker.process(job_id="x", storage_path="x", entity_type="communication")
    except ValueError as error:
        assert "Unsupported entity type" in str(error)
        return
    raise AssertionError("unsupported entity type was accepted")
