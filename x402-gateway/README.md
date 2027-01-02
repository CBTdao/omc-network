# OMC x402 gateway

Verifiable AI compute, paid per call over HTTP 402 (x402 `exact` scheme).
The gateway is a pure resource server: it holds no keys and never touches
funds — a facilitator verifies and settles each payment to `X402_PAY_TO`.

## Endpoints

| Route | Price (default) | What it returns |
|---|---|---|
| `POST /v1/chat/completions` | 0.01 USDC | OpenAI-compatible chat from llama.cpp (Qwen3-1.7B, non-streaming, max 256 tokens) |
| `POST /v1/upscale` | 0.03 USDC | Optional; Real-ESRGAN 4x upscale when `UPSCALE_URL` is set |
| `GET /health` | free | Liveness and current config summary |
| `GET /docs` | free | OpenAPI UI |

Every paid response carries a receipt — `x_receipt` in the JSON body and an
`X-OMC-Receipt` header (base64 JSON) — with input/output SHA-256 hashes,
latency, engine/model, price, network and payout address.

## Networks

Defaults to **Base Sepolia (`eip155:84532`) + `https://x402.org/facilitator`**
with USDC, because that facilitator works out of the box for testing.

BSC mainnet (`eip155:56`, USDT) needs a facilitator that supports BNB Chain —
the B402 facilitator from onboarding. Switch with `.env`:

```dotenv
X402_NETWORK=eip155:56
X402_FACILITATOR_URL=<B402 facilitator URL>
```

`b402/bazaar.json` is the BSC mainnet listing metadata (payment network and
asset fields must match the deployed `.env`).

## Test locally (no chain, no Docker)

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python -m unittest discover -s tests -v
python scripts/smoke_test.py        # 402 challenge, no facilitator call
```

## Deploy on a Linux host (Oracle Cloud ARM / any Docker host)

```bash
cd x402-gateway
mkdir -p models
# Qwen3-1.7B Q4_K_M GGUF (~1.1 GB)
hf download Qwen/Qwen3-1.7B-GGUF Qwen3-1.7B-Q4_K_M.gguf --local-dir ./models

cp .env.example .env               # set X402_PAY_TO, network, facilitator
docker compose up -d --build
curl http://127.0.0.1:4021/health
```

Put TLS in front (Caddy / Nginx / Cloudflare Tunnel) and expose only the
gateway; llama.cpp stays on the internal compose network. Do not open `:4021`
to the public internet over plain HTTP.

## Layout

```
app/config.py          settings from env; no secrets, no keys
app/main.py            FastAPI app, paid handlers, x402 middleware, receipts
b402/bazaar.json       BSC mainnet Bazaar metadata (kept for B402 onboarding)
scripts/smoke_test.py  offline paywall smoke test
tests/test_gateway.py  unit tests (config, 402 challenge, upscale toggle)
Dockerfile             gateway image
docker-compose.yml     llama.cpp server + gateway
```
