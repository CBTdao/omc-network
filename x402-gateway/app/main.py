"""OMC x402 gateway — paid compute endpoints behind an HTTP 402 paywall.

Two paid endpoints:

    POST /v1/chat/completions   OpenAI-compatible chat, backed by llama.cpp
    POST /v1/upscale            Real-ESRGAN 4x image upscale, backed by p0-worker
    GET  /health                free, liveness + config summary

Payments: x402 "exact" scheme on the configured EVM network. The facilitator
verifies the EIP-3009 / Permit2 payload and settles the stablecoin transfer to
X402_PAY_TO. This server holds no keys and never touches funds.

Every paid response carries a receipt (JSON field `x_receipt` for chat, header
`X-OMC-Receipt` for upscale): hashes of the input and output, wall-clock
latency, model/engine, and the price that was charged. The receipt is the
difference between "another API" and "compute you can verify".
"""

from __future__ import annotations

import base64
import hashlib
import json
import time
import uuid

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, Response

from .config import Settings, load_settings


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _b64json(obj: dict) -> str:
    raw = json.dumps(obj, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return base64.b64encode(raw).decode("ascii")


def _price_amount(settings: Settings, display: str, atomic: int) -> dict:
    """x402 AssetAmount dict — explicit asset + atomic units, no implicit USDC."""
    return {
        "amount": str(atomic),
        "asset": settings.asset,
        "extra": {"name": settings.asset_symbol, "decimals": settings.asset_decimals},
    }


def _install_x402(app: FastAPI, settings: Settings) -> None:
    """Attach the x402 payment middleware for the paid routes.

    Imported lazily so the module import itself never depends on the SDK, and
    so a missing dependency yields a readable message instead of a stack trace.
    """
    try:
        from x402.http import FacilitatorConfig, HTTPFacilitatorClient, PaymentOption
        from x402.http.middleware.fastapi import PaymentMiddlewareASGI
        from x402.http.types import RouteConfig
        from x402.mechanisms.evm.exact import ExactEvmServerScheme
        from x402.schemas import AssetAmount
        from x402.server import x402ResourceServer
    except ImportError as exc:  # pragma: no cover - depends on install
        raise RuntimeError(
            "x402 SDK (with EVM extras) is not installed. "
            "Run: pip install -r requirements.txt"
        ) from exc

    facilitator = HTTPFacilitatorClient(
        FacilitatorConfig(url=settings.facilitator_url)
    )
    server = x402ResourceServer(facilitator)
    server.register(settings.network, ExactEvmServerScheme())

    routes: dict[str, object] = {
        "POST /v1/chat/completions": RouteConfig(
            accepts=[
                PaymentOption(
                    scheme="exact",
                    network=settings.network,
                    pay_to=settings.pay_to,
                    price=AssetAmount(**_price_amount(
                        settings, settings.price_chat_display, settings.price_chat_atomic
                    )),
                )
            ],
            mime_type="application/json",
            description=(
                "Qwen3 chat completion on CPU: up to LLAMA_MAX_TOKENS output tokens, "
                "non-streaming, OpenAI-compatible JSON + verified receipt."
            ),
        )
    }
    if settings.upscale_enabled:
        routes["POST /v1/upscale"] = RouteConfig(
            accepts=[
                PaymentOption(
                    scheme="exact",
                    network=settings.network,
                    pay_to=settings.pay_to,
                    price=AssetAmount(**_price_amount(
                        settings, settings.price_upscale_display, settings.price_upscale_atomic
                    )),
                )
            ],
            mime_type="application/json",
            description=(
                "Real-ESRGAN x4 image upscale from base64 PNG/JPEG input; returns "
                "base64 PNG + dimensions, provider and receipt."
            ),
        )

    app.add_middleware(PaymentMiddlewareASGI, routes=routes, server=server)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()

    app = FastAPI(
        title="OMC x402 gateway",
        version="0.1.0",
        description=(
            "Verifiable compute, settled per call over x402. "
            "No API keys: pay per request through HTTP 402."
        ),
    )
    app.state.settings = settings

    # --- free endpoints -------------------------------------------------
    @app.get("/health")
    async def health() -> dict:
        return {
            "status": "ok",
            "service": "omc-x402-gateway",
            "version": "0.1.0",
            "network": settings.network,
            "pay_to": settings.pay_to,
            "asset": settings.asset_symbol,
            "price": {
                "chat": f"{settings.price_chat_display} {settings.asset_symbol}",
                "upscale": (
                    f"{settings.price_upscale_display} {settings.asset_symbol}"
                    if settings.upscale_enabled
                    else None
                ),
            },
            "endpoints": {
                "chat": "/v1/chat/completions",
                "upscale": "/v1/upscale" if settings.upscale_enabled else None,
            },
            "model": settings.llama_model,
        }

    @app.get("/")
    async def index() -> dict:
        return {
            "service": "omc-x402-gateway",
            "docs": "/docs",
            "health": "/health",
            "paid_endpoints": [
                "POST /v1/chat/completions",
                *(["POST /v1/upscale"] if settings.upscale_enabled else []),
            ],
        }

    # --- paid endpoints -------------------------------------------------
    @app.post("/v1/chat/completions")
    async def chat_completions(request: Request):
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="invalid JSON body")

        if not isinstance(body, dict):
            raise HTTPException(status_code=400, detail="JSON object expected")
        messages = body.get("messages")
        if not isinstance(messages, list) or not messages:
            raise HTTPException(status_code=400, detail="messages[] is required")
        if body.get("stream"):
            raise HTTPException(
                status_code=400, detail="stream is not supported; send stream=false"
            )

        try:
            requested_max = int(body.get("max_tokens") or settings.llama_max_tokens)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="max_tokens must be an integer")
        max_tokens = max(1, min(requested_max, settings.llama_max_tokens))

        payload = {
            "model": settings.llama_model,
            "messages": messages,
            "max_tokens": max_tokens,
            "stream": False,
        }
        if "temperature" in body:
            try:
                payload["temperature"] = float(body["temperature"])
            except (TypeError, ValueError):
                raise HTTPException(status_code=400, detail="temperature must be a number")

        inbound = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
        t0 = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=settings.llama_timeout_s) as client:
                upstream = await client.post(
                    f"{settings.llama_url}/v1/chat/completions", json=payload
                )
        except httpx.TimeoutException:
            raise HTTPException(status_code=504, detail="inference timed out")
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"inference backend error: {exc}")
        latency_ms = int((time.perf_counter() - t0) * 1000)

        if upstream.status_code >= 400:
            raise HTTPException(
                status_code=502,
                detail=f"inference backend returned {upstream.status_code}",
            )
        try:
            data = upstream.json()
        except ValueError:
            raise HTTPException(status_code=502, detail="inference backend returned non-JSON")

        try:
            content = data["choices"][0]["message"]["content"] or ""
        except (KeyError, IndexError, TypeError):
            raise HTTPException(status_code=502, detail="unexpected backend response shape")

        usage = data.get("usage") or {}
        receipt = {
            "request_id": uuid.uuid4().hex,
            "kind": "chat",
            "engine": "llama.cpp",
            "model": data.get("model") or settings.llama_model,
            "input_sha256": _sha256(inbound),
            "output_sha256": _sha256(content.encode("utf-8")),
            "prompt_tokens": usage.get("prompt_tokens"),
            "completion_tokens": usage.get("completion_tokens"),
            "latency_ms": latency_ms,
            "served_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "price": f"{settings.price_chat_display} {settings.asset_symbol}",
            "network": settings.network,
            "pay_to": settings.pay_to,
        }
        data["x_receipt"] = receipt
        response = JSONResponse(data)
        response.headers["X-OMC-Receipt"] = _b64json(receipt)
        return response

    if settings.upscale_enabled:
        @app.post("/v1/upscale")
        async def upscale(request: Request):
            try:
                body = await request.json()
            except Exception:
                raise HTTPException(status_code=400, detail="invalid JSON body")
            if not isinstance(body, dict) or not body.get("image"):
                raise HTTPException(status_code=400, detail="image (base64) is required")

            raw = json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8")
            t0 = time.perf_counter()
            try:
                async with httpx.AsyncClient(timeout=settings.upscale_timeout_s) as client:
                    upstream = await client.post(
                        f"{settings.upscale_url}/api/upscale", json=body
                    )
            except httpx.TimeoutException:
                raise HTTPException(status_code=504, detail="upscale timed out")
            except httpx.HTTPError as exc:
                raise HTTPException(status_code=502, detail=f"upscale backend error: {exc}")
            latency_ms = int((time.perf_counter() - t0) * 1000)

            try:
                data = upstream.json()
            except ValueError:
                raise HTTPException(status_code=502, detail="upscale backend returned non-JSON")
            if upstream.status_code >= 400 or not data.get("ok"):
                raise HTTPException(
                    status_code=502,
                    detail=f"upscale backend returned {upstream.status_code}",
                )

            out_image = data.get("image", "")
            receipt = {
                "request_id": uuid.uuid4().hex,
                "kind": "upscale",
                "engine": "Real-ESRGAN x4 (ONNX Runtime)",
                "input_sha256": _sha256(raw),
                "output_sha256": _sha256(out_image.encode("ascii", "ignore")),
                "width": data.get("out_w"),
                "height": data.get("out_h"),
                "scale": data.get("scale", 4),
                "latency_ms": latency_ms,
                "provider": data.get("provider"),
                "served_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "price": f"{settings.price_upscale_display} {settings.asset_symbol}",
                "network": settings.network,
                "pay_to": settings.pay_to,
            }
            data["x_receipt"] = receipt
            response = JSONResponse(data)
            response.headers["X-OMC-Receipt"] = _b64json(receipt)
            return response

    _install_x402(app, settings)
    return app


def main() -> None:  # pragma: no cover - entry point
    import uvicorn

    settings = load_settings()
    uvicorn.run(create_app(settings), host="0.0.0.0", port=4021)


if __name__ == "__main__":  # pragma: no cover
    main()
