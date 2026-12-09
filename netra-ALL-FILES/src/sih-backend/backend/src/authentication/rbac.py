from __future__ import annotations

ROLES = {"admin": {"manage_users", "import_datasets", "manage_sources", "manage_system_configuration"},
         "investigator": {"search_data", "analyze_networks", "create_investigation_workspaces", "save_findings"},
         "analyst": {"analyze_datasets", "create_reports", "run_analytics"},
         "viewer": {"read_only_access"}}


def authorize(role: str, action: str) -> bool:
    normalized_role = role.strip().lower()
    return action in ROLES.get(normalized_role, set())


def get_role_capabilities(role: str) -> list[str]:
    return sorted(ROLES.get(role.strip().lower(), set()))
