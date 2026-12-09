# Dataset import mapping

An administrator must register the source before uploading a file. A source has a URL, organization, licence/version where available, checksum, and one classification. The import classification must match that source exactly.

| Reviewed mapping | Destination | Required rule |
| --- | --- | --- |
| NCRB court-disposal columns | `ncrb_court_disposal_statistics` | Source classification is `AGGREGATE_STATISTICS`; never map names, FIR identifiers, vehicles, or phones. |
| Public person records | `persons` | Preserve only columns present in the source and attach `original_record`. |
| Public organization records | `organizations` | Preserve its source URL and source name. |
| Anonymized network records | `communications`, `transactions`, `entity_relationships` | Classification must be `ANONYMIZED_PUBLIC_DATA`; never de-anonymize. |

The trusted worker accepts CSV, JSON arrays, and XLSX. It normalizes whitespace and telephone punctuation, validates provenance, and records rejected rows/duplicates on `data_import_jobs`. A reviewed mapping must choose the target entity type; the worker does not infer a person or case from a column name.

The following NCRB headings map exactly when supplied: `Cases Pending Trial from Previous Year` → `pending_previous_year`, `Cases Sent for Trial During the Year` → `sent_for_trial`, `Total Cases for Trial` → `total_cases_for_trial`, and so on for the matching lower-snake-case columns in the aggregate table. Keep the untouched input in `original_record` for auditability.
