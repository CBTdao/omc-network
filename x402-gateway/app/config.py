"""OMC x402 gateway — settings loaded from environment.

Everything here is deployment configuration only: no wallet, no private keys.
The gateway is a pure resource server: it never signs, never holds funds.
Payments are verified and settled by the configured x402 facilitator.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation

# CAIP-2 network -> (default settlement asset, symbol, decimals)
# BSC testnet / mainnet settle in Binance-Peg USDT; Base settles in USDC.
NETWORK_ASSETS: dict[str, tuple[str, str, int]] = {
    "eip155:97": ("0x337610d27c682E347C9cD60BD4b3b107C9d34dDd", "USDT", 18),
    "eip155:56": ("0x55d398326f99059fF775485246999027B3197955", "USDT", 18),
    "eip155:84532": ("0x036CbD53842c5426634e7929541eC2318f3dCF7e", "USDC", 6),
    "eip155:8453": ("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "USDC", 6),
}

DEFAULT_NETWORK = "eip155:84532"  # Base Sepolia — x402.org facilitator sandbox; BSC mainnet after B402 onboarding


def _env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).strip()


def _to_atomic(price: str, decimals: int) -> int:
    """Convert a human price such as '0.01' into atomic token units."""
    try:
        value = Decimal(price)
    except InvalidOperation as exc:
        raise ValueError(f"invalid price: {price!r}") from exc
    if value <= 0:
        raise ValueError(f"price must be positive: {price!r}")
    return int(value * (10**decimals))


@dataclass(frozen=True)
class Settings:
    pay_to: str
    network: str
    facilitator_url: str
    asset: str
    asset_symbol: str
    asset_decimals: int
    price_chat_display: str
    price_chat_atomic: int
    price_upscale_display: str
    price_upscale_atomic: int
    llama_url: str
    llama_model: str
    llama_max_tokens: int
    llama_timeout_s: float
    upscale_url: str
    upscale_timeout_s: float
    public_base_url: str

    @property
    def upscale_enabled(self) -> bool:
        return bool(self.upscale_url)


def load_settings() -> Settings:
    network = _env("X402_NETWORK", DEFAULT_NETWORK)
    if network not in NETWORK_ASSETS:
        raise ValueError(
            f"unsupported X402_NETWORK {network!r}; "
            f"expected one of {sorted(NETWORK_ASSETS)}"
        )
    asset_default, symbol_default, decimals_default = NETWORK_ASSETS[network]

    pay_to = _env("X402_PAY_TO")
    if not pay_to:
        raise ValueError(
            "X402_PAY_TO is required — the EVM address that receives payments"
        )

    asset = _env("X402_ASSET", asset_default)
    symbol = _env("X402_ASSET_SYMBOL", symbol_default)
    decimals = int(_env("X402_ASSET_DECIMALS", str(decimals_default)))

    price_chat = _env("X402_PRICE_CHAT", "0.01")
    price_upscale = _env("X402_PRICE_UPSCALE", "0.03")

    return Settings(
        pay_to=pay_to,
        network=network,
        facilitator_url=_env("X402_FACILITATOR_URL", "https://x402.org/facilitator"),
        asset=asset,
        asset_symbol=symbol,
        asset_decimals=decimals,
        price_chat_display=price_chat,
        price_chat_atomic=_to_atomic(price_chat, decimals),
        price_upscale_display=price_upscale,
        price_upscale_atomic=_to_atomic(price_upscale, decimals),
        llama_url=_env("LLAMA_URL", "http://127.0.0.1:8080").rstrip("/"),
        llama_model=_env("LLAMA_MODEL", "qwen3-1.7b"),
        llama_max_tokens=int(_env("LLAMA_MAX_TOKENS", "256")),
        llama_timeout_s=float(_env("LLAMA_TIMEOUT_SECONDS", "120")),
        upscale_url=_env("UPSCALE_URL").rstrip("/"),
        upscale_timeout_s=float(_env("UPSCALE_TIMEOUT_SECONDS", "180")),
        public_base_url=_env("PUBLIC_BASE_URL", "http://127.0.0.1:4021").rstrip("/"),
    )
