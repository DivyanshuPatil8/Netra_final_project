from __future__ import annotations

import json
import os
from typing import Any

import httpx

from src.config import settings


class AIAnalysisService:
    """Backend Investigator AI service backed by Google Gemini API with strict provenance guards."""

    def __init__(
        self,
        api_key: str | None = None,
        model: str | None = None,
        api_base: str | None = None,
        timeout: float = 20.0,
    ) -> None:
        self._api_key = api_key if api_key is not None else os.getenv("GEMINI_API_KEY", settings.gemini_api_key)
        self._model = model or os.getenv("GEMINI_MODEL", settings.gemini_model) or "gemini-3.8-flash"
        self._api_base = (api_base or os.getenv("GEMINI_API_BASE", settings.gemini_api_base)).rstrip("/")
        self._timeout = timeout

    def _call_gemini(self, prompt: str, system_instruction: str) -> str | None:
        if not self._api_key:
            return None
        url = f"{self._api_base}/models/{self._model}:generateContent"
        payload = {
            "system_instruction": {"parts": [{"text": system_instruction}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.3, "maxOutputTokens": 4096},
        }
        try:
            with httpx.Client(timeout=self._timeout) as client:
                resp = client.post(
                    url,
                    headers={
                        "Content-Type": "application/json",
                        "x-goog-api-key": self._api_key,
                    },
                    json=payload,
                )
                resp.raise_for_status()
                data = resp.json()
            candidates = data.get("candidates") or []
            if not candidates:
                return None
            parts = (candidates[0].get("content") or {}).get("parts") or []
            text = "".join(str(p.get("text", "")) for p in parts).strip()
            return text or None
        except Exception:
            # Never propagate raw HTTP exceptions that might carry request metadata;
            # fall back safely to deterministic grounded output.
            return None

    def summarize_case(self, case: dict[str, Any]) -> dict[str, Any]:
        provenance = self._provenance(case)
        if provenance is None:
            return self._unknown("No source-backed case record was supplied.", "Source ID, name, and URL are required.")

        system_prompt = (
            "You are NETRA Investigator AI. Summarize only the supplied source-backed case record. "
            "Never invent people, case numbers, dates, or criminal guilt. "
            "Clearly distinguish established facts from unknown or missing fields."
        )
        user_prompt = (
            f"Case record (JSON):\n{json.dumps(case, default=str)}\n\n"
            "Provide a thorough, well-structured investigative summary covering key facts, entities, and what remains unknown."
        )
        gemini_text = self._call_gemini(user_prompt, system_prompt)

        return {
            "summary": gemini_text
            or f"The source-backed record lists case number {case.get('case_number') or 'not published'} and crime type {case.get('crime_type') or 'not published'}.",
            "fact": "FACT",
            "evidence": [provenance],
            "inference": None,
            "missing_information": "Fields absent from the source record are unknown.",
            "confidence": "Medium",
            "provider": "gemini" if gemini_text else "deterministic-fallback",
            "model": self._model if gemini_text else None,
        }

    def summarize_entity_connections(self, entity_name: str, connections: list[dict[str, Any]]) -> dict[str, Any]:
        evidence = [item for connection in connections if (item := self._provenance(connection)) is not None]
        if not evidence:
            return self._unknown(
                f"No source-backed connection records were supplied for {entity_name}.",
                "Connection source ID, name, and URL are required.",
            )

        system_prompt = (
            "You are NETRA Investigator AI. Summarize the supplied connection records objectively. "
            "Do not assert guilt or infer undocumented relationships as facts."
        )
        user_prompt = (
            f"Entity: {entity_name}\n"
            f"Connection records (JSON):\n{json.dumps(connections[:30], default=str)}\n\n"
            "Summarize what the cited records show and note what remains unknown."
        )
        gemini_text = self._call_gemini(user_prompt, system_prompt)

        return {
            "finding": gemini_text or f"{entity_name} appears in {len(evidence)} source-backed connection records.",
            "fact": "FACT",
            "inference": "INFERENCE: the cited records may indicate a relationship pattern; they do not establish its nature.",
            "confidence": "Medium",
            "evidence": self._deduplicate_evidence(evidence),
            "missing_information": "No source alone establishes the nature of a relationship unless it explicitly states it.",
            "provider": "gemini" if gemini_text else "deterministic-fallback",
            "model": self._model if gemini_text else None,
        }

    def classify_entity(self, text: str) -> dict[str, Any]:
        return {"entity_type": None, "confidence": 0.0, "status": "UNKNOWN", "missing_information": "Classification requires a reviewed, source-backed extraction model."}

    def extract_entities(self, text: str) -> list[dict[str, str]]:
        """Return review candidates, never asserted entity facts."""
        candidates: list[dict[str, str]] = []
        for token in text.split():
            value = token.strip(".,;:()[]{}\"'")
            if len(value) > 2 and value not in {item["text"] for item in candidates}:
                candidates.append({"text": value, "status": "UNKNOWN", "note": "Extraction candidate requiring source-backed review."})
        return candidates[:5]

    @staticmethod
    def _provenance(record: dict[str, Any]) -> dict[str, str] | None:
        fields = ("source_id", "source_name", "source_url")
        if not all(record.get(field) for field in fields):
            return None
        return {field: str(record[field]) for field in fields}

    @staticmethod
    def _deduplicate_evidence(evidence: list[dict[str, str]]) -> list[dict[str, str]]:
        return list({(item["source_id"], item["source_url"]): item for item in evidence}.values())

    @staticmethod
    def _unknown(finding: str, missing_information: str) -> dict[str, Any]:
        return {"fact": "UNKNOWN", "finding": finding, "inference": None, "missing_information": missing_information, "evidence": [], "confidence": "Unknown"}
