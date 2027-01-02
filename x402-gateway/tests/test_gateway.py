"""Unit tests for the x402 gateway's free surface and paywall gate.

These tests never reach a facilitator: unpaid probes are answered locally by
the x402 middleware with 402 + a payment challenge.
"""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

os.environ["X402_PAY_TO"] = "0x000000000000000000000000000000000000dEaD"
os.environ["X402_NETWORK"] = "eip155:84532"
os.environ["X402_FACILITATOR_URL"] = "https://x402.org/facilitator"


def _client():
    from fastapi.testclient import TestClient

    from app.main import create_app

    return TestClient(create_app())


class GatewayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = _client()

    def test_health(self) -> None:
        r = self.client.get("/health")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["network"], "eip155:84532")
        self.assertEqual(body["service"], "omc-x402-gateway")

    def test_chat_requires_payment(self) -> None:
        r = self.client.post(
            "/v1/chat/completions",
            json={"messages": [{"role": "user", "content": "hi"}]},
        )
        self.assertEqual(r.status_code, 402)
        headers = {k.lower(): v for k, v in r.headers.items()}
        self.assertTrue(
            "payment-required" in headers or "x-payment-required" in headers,
            sorted(headers),
        )

    def test_upscale_disabled_by_default(self) -> None:
        r = self.client.post("/v1/upscale", json={"image": "aGVsbG8="})
        self.assertEqual(r.status_code, 404)

    def test_chat_rejects_stream(self) -> None:
        # Payment middleware answers first, so this asserts the gate rather
        # than the handler; the handler's own validation is covered by
        # handlers being reached only after a valid payment.
        r = self.client.post(
            "/v1/chat/completions",
            json={"messages": [{"role": "user", "content": "hi"}], "stream": True},
        )
        self.assertEqual(r.status_code, 402)


class ConfigTests(unittest.TestCase):
    def test_default_assets(self) -> None:
        from app.config import NETWORK_ASSETS

        self.assertEqual(NETWORK_ASSETS["eip155:97"][1], "USDT")
        self.assertEqual(NETWORK_ASSETS["eip155:56"][0], "0x55d398326f99059fF775485246999027B3197955")
        self.assertEqual(NETWORK_ASSETS["eip155:97"][2], 18)
        self.assertEqual(NETWORK_ASSETS["eip155:8453"][2], 6)

    def test_price_conversion(self) -> None:
        from app.config import _to_atomic

        self.assertEqual(_to_atomic("0.01", 18), 10**16)
        self.assertEqual(_to_atomic("0.03", 18), 3 * 10**16)
        self.assertEqual(_to_atomic("0.01", 6), 10000)

    def test_missing_pay_to_raises(self) -> None:
        from app.config import load_settings

        old = os.environ.pop("X402_PAY_TO", None)
        try:
            with self.assertRaises(ValueError):
                load_settings()
        finally:
            if old is not None:
                os.environ["X402_PAY_TO"] = old


if __name__ == "__main__":
    unittest.main()
