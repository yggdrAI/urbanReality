"""Security hygiene: no committed secrets; .env ignored."""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

SECRET_PATTERNS = [
    re.compile(r"api[_-]?key\s*=\s*['\"][A-Za-z0-9_\-]{16,}", re.I),
    re.compile(r"NASA_FIRMS_MAP_KEY\s*=\s*['\"][^'\"]+['\"]"),
    re.compile(r"DATA_GOV_API_KEY\s*=\s*['\"][^'\"]+['\"]"),
    re.compile(r"OPENAQ_API_KEY\s*=\s*['\"][^'\"]+['\"]"),
]

SKIP_DIRS = {".git", ".venv", "venv", "__pycache__", "node_modules", ".pytest_cache", "models", "data"}


def test_env_is_gitignored():
    gitignore = (ROOT / ".gitignore").read_text(encoding="utf-8")
    assert ".env" in gitignore


def test_no_hardcoded_api_keys_in_source():
    offenders = []
    for path in ROOT.rglob("*"):
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.suffix not in {".py", ".md", ".yaml", ".yml", ".json", ".toml", ".txt"}:
            continue
        if path.name in {".env", "forecast_aware_weather_status.json"}:
            continue
        # Allow .env.example placeholders
        if path.name.endswith(".example"):
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        for pat in SECRET_PATTERNS:
            if pat.search(text):
                # env("NAME") and documentation mentions are fine; only assignment with quoted secrets
                offenders.append(str(path.relative_to(ROOT)))
                break
    assert not offenders, f"Possible hardcoded secrets in: {offenders}"


def test_dotenv_example_has_no_real_secret_values():
    example = ROOT / ".env.example"
    if not example.exists():
        return
    text = example.read_text(encoding="utf-8")
    for line in text.splitlines():
        if "=" not in line or line.strip().startswith("#"):
            continue
        key, _, val = line.partition("=")
        key, val = key.strip(), val.strip().strip('"').strip("'")
        if not val:
            continue
        if key.endswith("_URL") or key.endswith("_ENDPOINT"):
            continue
        if not (key.endswith("_KEY") or key.endswith("_TOKEN") or key.endswith("_SECRET")):
            continue
        lowered = val.lower()
        assert (
            "your" in lowered
            or lowered in {"change_me", "xxx", "optional", "none"}
            or val.startswith("<")
        ), f"Suspicious .env.example secret for {key}: {val!r}"
