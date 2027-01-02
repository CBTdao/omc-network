#!/usr/bin/env python
"""Offline smoke test — proves the paywall answers 402 without touching a chain.

Run from the x402-gateway directory after `pip install -r requirements.txt`:

    python scripts/smoke_test.py

It checks:
  1. GET /health returns 200 with the configured network and prices.
  2. POST /v1/chat/completions with no payment returns 402 and carries the
     x402 payment-required challenge.
  3. POST /v1/upscale is absent (404) unless UPSCALE_URL is configured.

No facilitator request is made: an unpaid probe never reaches /verify or /settle.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

os.environ.setdefault("X402_PAY_TO", "0x000000000000000000000000000000000000dEaD")
os.environ.setdefault("X402_NETWORK", "eip155:84532")


def main() -> int:
    from fastapi.testclient import TestClient

    from app.config import load_settings
    from app.main import create_app

    settings = load_settings()
    client = TestClient(create_app(settings))

    health = client.get("/health")
    if health.status_code != 200:
        print("FAIL /health ->", health.status_code, health.text[:300])
        return 1
    print("OK   /health ->", json.dumps(health.json(), ensure_ascii=False))

    probe = client.post(
        "/v1/chat/completions",
        json={
            "model": "qwen3-1.7b",
            "messages": [{"role": "user", "content": "ping"}],
            "stream": False,
        },
    )
    if probe.status_code != 402:
        print("FAIL /v1/chat/completions ->", probe.status_code, probe.text[:300])
        return 1
    headers = {k.lower(): v for k, v in probe.headers.items()}
    challenge = headers.get("payment-required") or headers.get("x-payment-required")
    if not challenge:
        print("FAIL 402 response has no payment-required header:", sorted(headers))
        return 1
    print("OK   /v1/chat/completions -> 402, payment challenge present")

    upscale = client.post("/v1/upscale", json={"image": "aGVsbG8="})
    expected = 404 if not settings.upscale_enabled else 402
    if upscale.status_code != expected:
        print("FAIL /v1/upscale ->", upscale.status_code, "expected", expected)
        return 1
    print(f"OK   /v1/upscale -> {upscale.status_code} (expected {expected})")

    print("smoke test passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
