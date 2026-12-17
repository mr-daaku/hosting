# OpenWinScan — System Design v0.1

*Open-source, self-hosted deposit scanner for wallets (EVM first). Date: 17 Dec 2026. Language: Hinglish + technical English.*

## 0. Tere sawalon ke seedhe jawab

- **Blockscout 24/7 chalana?** Ho sakta hai (Docker + node + Postgres, 120GB+), par ye explorer hai. Isme address-watch aur webhook nahi hai, aur 10k addresses ko API se baar-baar poll karna mehnga padega. Hum apna halka scanner banate hain.
- **Ek baar run karun, agla block khud scan kare?** Haan. Last scanned block (cursor) DB mein save rehta hai. Crash ya restart ke baad wahin se aage badhta hai.
- **Multiple addresses, 10k+?** Haan. Addresses DB mein register hote hain, memory mein Set, aur scan ka kharcha address count pe nahi, chain ke transfer volume pe depend karta hai.
- **24/7 ya webhook?** Dono, alag kaam ke liye. 24/7 scanner (pull) = source of truth. Provider webhook (Alchemy jaisa push) = optional speed-up. Tere backend ko hamesha OpenWinScan ka apna signed webhook milega.
- **Lovable?** Lovable **dashboard** banayega. 24/7 scanner Lovable pe nahi chal sakta, wo ek chhota Node service hai (VPS/Docker pe). Section 12 mein dono ka plan hai.
- **Base URL + secret?** Tera wallet backend `OWS_BASE_URL` + `OWS_SECRET` se API call karega. OpenWinScan `WEBHOOK_URL` + `WEBHOOK_SECRET` se tujhe webhook bhejega.

## 1. Requirements

**Ek line mein:** wallet ke user addresses ko multi-chain watch karo, deposit confirm hone par signed webhook bhejo, kabhi double-credit ya miss mat karo.

**Functional**

- F1 Addresses bulk register / remove.
- F2 Token deposits (USDT, USDC, allowlisted contracts) detect karna, multiple EVM chains pe.
- F3 Native coin (BNB/ETH) deposits (limits Section 4 mein).
- F4 Confirmations + reorg safety.
- F5 Webhook delivery with retries aur replay.
- F6 Deposits query, tx-hash verify, block-range rescan.
- F7 Admin dashboard.

**Non-functional (numbers ke saath)**

- 10k addresses abhi, 100k tak headroom.
- Deposit confirm hone ke baad webhook p99 < 60 sec.
- Miss = 0 (at-least-once), double-credit = 0 by construction (idempotency).
- Ek 2 vCPU / 2GB VPS pe chale. Open-source, secrets kabhi log nahi.

**Out of scope v0.1:** funds sweep/send, private keys, non-EVM chains, fiat price, KYC, multi-tenant SaaS.

**Assumptions:** user addresses wallet backend xpub se banata hai (EVM mein ek address sab chains pe). Scanner sirf public addresses store karta hai.

## 2. Scale estimate (assumptions likhe hain, verify karna)

| Input | Assumption | Result |
| --- | --- | --- |
| Addresses | 10k (design 100k) | ek in-memory Set, < 10MB |
| BNB blocks | \~0.45s | \~190k blocks/din |
| ETH / Base / Polygon | 12s / \~2s / \~2s | 7k / 43k / 43k blocks/din |
| Token transfers | \~10/block BNB (assumption) | \~23KB per 3s tick, \~20GB/month RPC egress |
| Tip polling | har 3s, 1 call/chain | \~29k calls/din/chain |
| Deposits | 1/user/din, peak 10x | \~0.1/s avg, \~1/s peak |
| DB growth | \~0.5KB/deposit | < 2GB/saal |

**Conclusion:** ek Postgres + ek scanner process kaafi hai. Kafka/Redis nahi (YAGNI). Webhook queue = DB table (outbox).

## 3. Architecture

```
Wallet backend --(HMAC REST)--> [ API ] ---------+
     ^                                           v
     | signed webhook      [ Postgres: addresses, cursors, deposits, deliveries ]
[ Delivery worker ] <-- outbox -----------------+   ^
                                                     |
Lovable dashboard -> Supabase Edge proxy -(HMAC admin)-> [ API ]
                                      [ Scanner: 1 leader per chain ]
                                                     |
                       RPC router: RPC_1 ... RPC_n (fallback, cooldown)
                       (+ optional provider push -> same pipeline)
```

**Components (ek hi repo, ek hi process se shuru):**

1. **Scanner** — chain ka cursor, logs fetch, deposits save, reorg handle.
2. **RPC router** — `RPC_n`, `RPC_n_API`, `RPC_n_SUPPORT` env format (pichhle design wala), fallback + cooldown.
3. **Delivery worker** — outbox se webhooks bhejta hai, retry/backoff.
4. **API** — REST v1, HMAC auth.
5. **Postgres** — single source of truth.
6. **Dashboard** — Lovable, API se baat karta hai.

**Trade-offs**

| Choice | Kya solve karta hai | Kya bigadta hai | Kab badlo |
| --- | --- | --- | --- |
| Self-built scanner, Blockscout nahi | Halka, address-watch, webhook | Khud maintain | Poora explorer UI chahiye |
| Postgres (SQLite sirf dev) | ACID, SKIP LOCKED, LISTEN/NOTIFY | Ek aur service | Bahut chhota single-user setup |
| DB-as-outbox, no Kafka | Simple, atomic with deposit insert | \~1000 events/s se upar slow | Sustained > 500 webhook/s |
| Pull primary + push optional | Source of truth apne haath mein | Pull mein RPC cost | Native coins ke liye provider push |
| Single leader per chain | Duplicate nahi | Failover gap (seconds) | Multi-region needed |
| xpub wallet mein, scanner mein nahi | Scanner hack = funds safe, privacy leak nahi | Wallet ko derive karna padta | Kabhi nahi |
| REST + HMAC | Simple, har language mein | Chatty | Internal gRPC jab zarurat |

## 4. Scan engine

**Main loop (har chain ke liye, ek leader):**

1. `head = eth_blockNumber` (har \~2-3s, ya WebSocket newHeads).
2. Cursor se head tak batch mein `eth_getLogs`: `address = [USDT, USDC contracts]`, `topics = [Transfer]`. **Address filter nahi lagate**, logs aane ke baad `to` ko memory Set se match karte hain. Isse 10k ho ya 1M addresses, RPC calls same rehti hain.
3. Match hone par deposit `pending` banta hai. Jab `head - block >= conf` aur receipt dobara verify ho jaye, status `confirmed` aur webhook outbox mein.
4. Deposits + block hashes + cursor ek hi DB transaction mein. Cursor update `WHERE next = old AND epoch = mine` (compare-and-swap), taaki purana leader aage na badh sake.

**Chhote setups (< 500 addresses):** filtered getLogs (`topics[2] = addresses`) bhi chalega, payload chhota.

**Adaptive range:** provider “too many results / range” error de to range aadhi karo. Catch-up mein 500-2000 blocks/call.

**Reorg:** last `conf + 32` blocks ka hash ring DB mein. Har tick pe cursor-1 ka hash chain se compare karo. Mismatch par fork point tak peeche jao, un blocks ke deposits `reorged` mark karo, `deposit.reorged` event bhejo (agar confirmed ja chuka tha), cursor rewind.

**Confirmations default:** BNB 20, ETH 12 (ya `finalized` tag), Base 20, Polygon 64. `CONF_<CHAIN>` se badlo.

**Native coin (BNB/ETH) ka sach:** logs mein nahi aata. Teen raaste: (a) provider push (Alchemy Address Activity jaisa) — recommended, (b) har block ke full transactions scan (sirf ETH jaisi dheemi chain pe, BNB pe bahut costly), (c) `POST /v1/verify` tx hash se. Internal/contract transfers aur selfdestruct sirf balance reconciliation ya trace se milte hain (known limitation).

**Tx verify:** `eth_getTransactionByHash` + receipt, sirf watched address aur allowlisted contract ke liye deposit banata hai.

**Rescan:** admin `from_block..to_block` dobara scan kare. `UNIQUE(chain, tx_hash, log_index)` ki wajah se duplicate nahi banta.

**Reconciliation (nightly):** sample addresses ka `balanceOf` vs ledger (confirmed deposits - sweeps). Balance zyada = miss hua deposit, alert.

## 5. Data model (Postgres)

```sql
CREATE TABLE addresses (
  id BIGSERIAL PRIMARY KEY,
  address TEXT UNIQUE NOT NULL CHECK (address = lower(address)),
  ref TEXT,                       -- tere backend ka user id
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX ON addresses (ref);

CREATE TABLE tokens (chain TEXT, symbol TEXT, contract TEXT, decimals INT,
  min_amount NUMERIC(78,0) DEFAULT 0, enabled BOOL DEFAULT true,
  PRIMARY KEY (chain, contract));

CREATE TABLE cursors (chain TEXT PRIMARY KEY, next_block BIGINT NOT NULL, epoch BIGINT NOT NULL DEFAULT 0);
CREATE TABLE block_ring (chain TEXT, number BIGINT, hash TEXT, PRIMARY KEY (chain, number));

CREATE TABLE deposits (
  id TEXT PRIMARY KEY,            -- ULID
  chain TEXT NOT NULL, tx_hash TEXT NOT NULL, log_index INT NOT NULL, -- native = -1
  address_id BIGINT NOT NULL REFERENCES addresses(id),
  asset TEXT NOT NULL, contract TEXT, decimals INT NOT NULL,
  amount NUMERIC(78,0) NOT NULL,  -- raw units, kabhi float nahi
  block_number BIGINT NOT NULL, block_hash TEXT NOT NULL,
  status TEXT NOT NULL,           -- pending | confirmed | reorged | dust
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(), confirmed_at TIMESTAMPTZ,
  UNIQUE (chain, tx_hash, log_index));
CREATE INDEX ON deposits (status, chain, block_number);
CREATE INDEX ON deposits (address_id, block_number DESC);

CREATE TABLE deliveries (
  id BIGSERIAL PRIMARY KEY, deposit_id TEXT REFERENCES deposits(id),
  event TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', -- pending | sent | dead
  attempts INT DEFAULT 0, next_at TIMESTAMPTZ DEFAULT now(),
  last_http INT, last_error TEXT);
CREATE INDEX ON deliveries (next_at) WHERE status = 'pending';

CREATE TABLE api_keys (key_id TEXT PRIMARY KEY, secret_enc BYTEA NOT NULL, scopes TEXT[] NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(), revoked_at TIMESTAMPTZ, last_used_at TIMESTAMPTZ);
CREATE TABLE audit_log (id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ DEFAULT now(), actor TEXT, action TEXT, detail JSONB);
```

**Rules:** address lookup memory Set se, change par `LISTEN/NOTIFY` se reload. Webhook worker `FOR UPDATE SKIP LOCKED` se jobs uthata hai. Purane `deliveries` aur `block_ring` ko prune karo.

## 6. API contract (REST v1)

**Auth (server-to-server):** headers `X-OWS-Key`, `X-OWS-Timestamp`, `X-OWS-Signature = HMAC_SHA256(secret, ts + "\n" + METHOD + "\n" + path_with_query + "\n" + sha256hex(body))`. Timestamp ±300s. Writes pe nonce dedupe. Sirf HTTPS. Scopes: `read`, `write`, `admin`.

| Endpoint | Kaam | Scope |
| --- | --- | --- |
| `POST /v1/addresses` | Batch register (max 1000, `Idempotency-Key`) | write |
| `GET /v1/addresses/{address}` | Status | read |
| `DELETE /v1/addresses/{address}` | Watch band (history rehti hai) | write |
| `GET /v1/deposits?address=&ref=&chain=&status=&limit=&cursor=` | List, cursor pagination (max 200) | read |
| `GET /v1/deposits/{id}` | Detail + delivery attempts | read |
| `POST /v1/deposits/{id}/redeliver` | Webhook dobara | write |
| `POST /v1/verify` | `{chain, tx_hash}` verify | write |
| `POST /v1/chains/{chain}/rescan` | Block range rescan | admin |
| `GET /v1/chains` | head, cursor, lag, provider health | read |
| `PUT /v1/webhook` | URL set, secret rotate | admin |
| `GET /livez`, `/readyz`, `/metrics` | Health aur Prometheus (private network) | — |

**Register example**

```
POST /v1/addresses
Idempotency-Key: 5b1e-...
{ "addresses": [ { "address": "0xabc...", "ref": "user_123" } ] }
-> 200 { "created": 1, "existing": 0, "invalid": [] }
```

**Error envelope (sab endpoints pe):** `{ "error": { "code": "rate_limited", "message": "...", "request_id": "req_...", "retryable": true } }`. Rate limit par `429` + `Retry-After`. Same `Idempotency-Key` + alag body = `422`. Versioning additive, breaking change par `/v2`.

## 7. Webhooks

**Events:** `deposit.confirmed` (isi pe credit karo), `deposit.reorged` (reverse/hold), `deposit.pending` (optional, sirf UI ke liye, credit mat karna).

```
POST <WEBHOOK_URL>
X-OWS-Event-Id: evt_01J...
X-OWS-Timestamp: 1765950000
X-OWS-Signature: v1=<hex>[,v1=<hex2>]
{ "id": "evt_01J...", "type": "deposit.confirmed",
  "data": { "deposit_id": "dep_01J...", "chain": "bnb", "tx_hash": "0x...", "log_index": 475,
    "address": "0x...", "ref": "user_123", "asset": "USDT", "contract": "0x55d3...",
    "amount": "100000000000000000", "decimals": 18, "block_number": 139262636, "confirmations": 20 } }
```

**Signature:** `HMAC_SHA256(secret, timestamp + "." + rawBody)`. Rotation ke liye 2 secrets ek saath valid.

**Delivery:** 2xx within 8s = ack. `410` = endpoint band. Baaki par retry: 10s, 30s, 2m, 10m, 30m, 2h, 6h, 24h (jitter ke saath), phir `dead` aur alert. Dashboard se replay. Per-endpoint circuit breaker.

**Receiver (tere backend mein)**

```js
import crypto from 'node:crypto';
export function verify(rawBody, headers, secrets) {
  const ts = Number(headers['x-ows-timestamp']);
  if (!ts || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const sigs = String(headers['x-ows-signature']).split(',').map(s => s.trim().replace('v1=', ''));
  return secrets.some(sec => {
    const mac = crypto.createHmac('sha256', sec).update(ts + '.' + rawBody).digest('hex');
    return sigs.some(s => s.length === mac.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(mac)));
  });
}
```

**Credit rules:** raw body pe verify, `deposit_id` pe idempotent credit, amount string/BigInt (float nahi), `contract` apni allowlist se dobara match, `reorged` aaye to balance hold/reverse.

## 8. Threat model

| # | Attack / problem | Asar | Defense |
| --- | --- | --- | --- |
| 1 | Fake token (same symbol) | Fake credit | Contract-address allowlist, symbol ignore |
| 2 | Fake Transfer event | Fake credit | getLogs sirf allowlisted contract se, `log.address` check, receipt re-verify |
| 3 | Dust spam (1 wei, 10k addresses) | Webhook/DB spam, cost | `min_amount` per token, kam = `dust` (webhook nahi), per-address rate cap, prune |
| 4 | Reorg / double-spend | Credit ke baad deposit gayab | Confirmations, hash ring, receipt re-check, `deposit.reorged` |
| 5 | Webhook replay | Double credit | Timestamp ±5min, receiver dedupe on `deposit_id` |
| 6 | Forged webhook | Fake credit | HMAC, HTTPS, optional IP allowlist, constant-time compare |
| 7 | API key leak | Addresses register/read | Scoped keys, rate limit, address quota, alert on spike, dual-secret rotation |
| 8 | API replay / MITM | Repeat writes | HMAC + timestamp + nonce + idempotency, TLS + HSTS |
| 9 | SSRF via webhook URL | Internal network / cloud metadata | https only, DNS resolve par private/link-local (169.254.x.x) block, no redirects, host allowlist, egress firewall |
| 10 | Lying / stale RPC | Fake ya hidden deposit | Provider diversity, head cross-check, bade amount par 2nd provider se confirm (receipt + block hash) |
| 11 | RPC rate-limit / credit drain | Scan ruk jaye | Router fallback, backoff, cooldown, lag alert |
| 12 | API DoS | Service down | Rate limit key/IP, body cap 1MB, timeouts, private network, reverse proxy |
| 13 | Do instances (double send) | Duplicate webhook | Advisory-lock leader + CAS cursor (epoch) + UNIQUE key + receiver idempotency |
| 14 | Silent miss (partial logs) | User credit nahi | Overlap rescan, hash-chain continuity, nightly `balanceOf` reconciliation, rescan/verify tools |
| 15 | Galat chain / galat token bheja | Funds “lost” | Detect nahi ho sakta. Wallet UI warnings, unrecognized-transfer log, recovery runbook |
| 16 | Native internal tx / selfdestruct | Detect nahi | Reconciliation / trace, documented limitation |
| 17 | USDT/USDC blacklist/pause | Funds freeze | Wallet policy: jaldi sweep, risk document |
| 18 | Fee-on-transfer / rebasing token | Amount mismatch | Sirf vetted tokens allowlist, decimals allowlist se (token call se nahi) |
| 19 | Float/precision bug | Galat amount | `NUMERIC(78,0)` + string/BigInt everywhere |
| 20 | Secrets in logs/DB/backups | Leak | Redaction, `secret_enc` (AES-GCM, master key), env/Docker secrets, gitleaks in CI |
| 21 | xpub leak | Privacy (addresses link), funds safe | xpub sirf wallet backend mein, scanner mein kabhi nahi |
| 22 | Supply chain (deps, malicious PR) | Backdoor | Lockfile, pinned versions, Dependabot, 2 reviews, signed releases (cosign), SBOM, kam dependencies |
| 23 | Dashboard XSS/CSRF/privilege | Admin takeover | Supabase auth + MFA, RLS admin-only, secret server-side proxy mein, CSP, destructive pe type-to-confirm |
| 24 | Admin galti (wrong rescan, token off) | Inconsistent state | Audit log, dry-run, role scopes |
| 25 | Clock skew | Valid requests reject | NTP/chrony, 401 mein server time |
| 26 | Disk full / DB corruption | Halt | Disk alert, daily `pg_dump` + WAL, restore drill, retention |

## 9. Failure stories (kya hota hai jab kuch toot jaye)

| Failure | Behaviour |
| --- | --- |
| Ek RPC down / 429 | Provider cooldown 60s, agle `RPC_n` pe. Ek call par max 3 try (retry budget) |
| Saare RPC down | Cursor wahin, kuch skip nahi. `readyz` fail, alert. Wapas aane par catch-up (BNB 1 ghanta = \~8k blocks = kuch calls) |
| Process crash | Restart, cursor se resume. Cursor sirf deposits ke saath commit hota hai |
| Do instances | Advisory lock leader, CAS cursor purane ko rok deta hai |
| Webhook receiver down | Outbox mein jama, backoff retry, 72h baad `dead` + alert + replay |
| DB down | Scanner aur API ruk jaate hain (fail closed), koi data nahi khota. Restart par resume |
| Reorg | Rewind + `reorged` events (Section 4) |
| Deposit burst (spam) | `dust` filter, delivery worker rate-limited, backlog age alert |
| Secret leak | Naya secret generate, dual-secret window, purana revoke, audit log check |
| Recovery storm | Delivery worker slow-start, jitter, circuit breaker half-open |

## 10. Observability

**Metrics (low-cardinality, user\_id label kabhi nahi):** `ows_chain_head`, `ows_chain_cursor`, `ows_chain_lag_blocks`, `ows_rpc_requests_total{provider,method,status}`, `ows_rpc_latency_seconds`, `ows_deposits_total{chain,asset,status}`, `ows_webhook_attempts_total{status}`, `ows_outbox_oldest_age_seconds`, `ows_reorgs_total`, `ows_addresses_total`.

**SLO:** 99% deposits ka confirmed webhook (conf time + 60s) ke andar, 30 din window.

**Page (symptom):** lag > 2x conf blocks 5 min se zyada, oldest pending webhook > 15 min, saare providers fail, reorg depth > conf, reconciliation mismatch. **Ticket (cause):** CPU/disk/RPC error rate.

**Health:** `/livez` sirf process. `/readyz` = DB ok + har chain lag threshold ke andar + kam se kam ek healthy provider. Telemetry async, request path pe blocking nahi.

## 11. Deployment aur config

**VPS:** 2 vCPU / 2GB / 40GB, Docker, Caddy (HTTPS). API ko sirf wallet backend ke IP se allow karo.

```yaml
services:
  core:
    image: ghcr.io/<you>/openwinscan-core:0.1.0
    env_file: .env
    depends_on: [db]
    restart: unless-stopped
    read_only: true
    user: 10001:10001
  db:
    image: postgres:17
    volumes: [pgdata:/var/lib/postgresql/data]
    restart: unless-stopped
  caddy:
    image: caddy:2
    ports: [443:443]
volumes:
  pgdata: {}
```

**.env (RPC format pichhle design wala):**

```
RPC_1=https://{CHAIN}.g.alchemy.com/v2/{API}
RPC_1_API=KEY
RPC_1_SUPPORT=bnb:bnb-mainnet,eth:eth-mainnet,base:base-mainnet,polygon:polygon-mainnet
RPC_2=https://{CHAIN}.publicnode.com
RPC_2_API=none
RPC_2_SUPPORT=bnb:bsc-rpc,eth:ethereum-rpc,base:base-rpc,polygon:polygon-bor-rpc
CHAINS=bnb
TOKENS_BNB=USDT:0x55d3...:18,USDC:0x8AC7...:18   # explorer se verify karo
OWS_DATABASE_URL=postgres://...
OWS_MASTER_KEY=<32 byte random>
OWS_WEBHOOK_URL=https://wallet.example.com/webhook/deposit
OWS_WEBHOOK_SECRETS=secretA,secretB
OWS_ALLOWED_WEBHOOK_HOSTS=wallet.example.com
```

**Backup:** daily `pg_dump` + WAL, off-site, restore ka drill. Upgrade: image tag badlo, migrations startup par.

## 12. Lovable: kya banega aur kaise do

**Lovable banayega:** admin dashboard (React + Supabase). **Lovable nahi banayega:** scanner/API core (24/7 daemon). Core alag repo/service hai (Section 13).

**Pages:** Overview (chain cards: head, cursor, lag, provider health, deposits/hour), Deposits (filters + detail drawer + Redeliver), Addresses (search, CSV bulk add, remove), Webhooks (URL, test ping, rotate secret, delivery log, dead-letter replay), Chains & Tokens (conf, allowlist, min\_amount), Rescan (admin, confirm), API Keys (secret sirf ek baar dikhao), Audit log.

**Lovable ko ye prompt copy-paste karo:**

```
Build an admin dashboard called OpenWinScan Admin using React, TypeScript, Tailwind and shadcn/ui. Dark theme: background #0B1220, primary cyan #22D3EE, success emerald #34D399, danger #F87171. Use Supabase Auth (email + password, optional TOTP MFA) and a table admin_users(user_id) with RLS so only admins can use the app.

SECURITY RULES: the browser must never see the OpenWinScan secret. Create ONE Supabase Edge Function named ows-proxy. It reads secrets OWS_BASE_URL, OWS_KEY_ID and OWS_SECRET from Supabase secrets, checks the caller is an admin, allows only a whitelist of API paths, signs every request (HMAC-SHA256 over timestamp, method, path+query and sha256 of body; headers X-OWS-Key, X-OWS-Timestamp, X-OWS-Signature) and forwards it to the core API. Never store tokens in localStorage. Never log secrets. All destructive actions (rescan, remove address, rotate secret, disable token) need a type-to-confirm dialog.

Pages: (1) Overview: one card per chain with head block, cursor, lag in blocks, status and provider health; deposits per hour chart; count of failed deliveries. (2) Deposits: table with filters (chain, status, address or ref, date), cursor pagination, detail drawer with explorer link and webhook attempts, Redeliver button. (3) Addresses: search, CSV bulk add, remove. (4) Webhooks: endpoint URL, send test ping, rotate secret, delivery log, dead-letter list with replay. (5) Chains and Tokens: confirmations, token allowlist, min amount. (6) Rescan: chain + from/to block, admin only. (7) API Keys: create and revoke, show the secret only once. (8) Audit log.

API endpoints to call through the proxy: GET /v1/chains, GET /v1/deposits, GET /v1/deposits/{id}, POST /v1/deposits/{id}/redeliver, POST /v1/addresses, GET /v1/addresses/{address}, DELETE /v1/addresses/{address}, PUT /v1/webhook, POST /v1/chains/{chain}/rescan. Error format: { error: { code, message, request_id, retryable } }. Amounts are strings in raw units with a decimals field: format them with BigInt, never floats.

Add a read-only demo mode with fake data when OWS_BASE_URL is not set. Include loading, empty and error states everywhere. Make it responsive.
```

**Steps:** (1) prompt do, (2) Supabase secrets set karo (`OWS_BASE_URL`, `OWS_KEY_ID`, `OWS_SECRET`), (3) core chalao, (4) dashboard se connect.

## 13. Open-source plan

```
openwinscan/
  apps/core/        scanner + delivery + API (Node/TypeScript)
  apps/dashboard/   Lovable export
  packages/sdk-js/  client + webhook verify
  deploy/           docker-compose, Caddyfile, .env.example
  docs/             THREAT_MODEL.md, API.md, RUNBOOK.md
  SECURITY.md  LICENSE  CONTRIBUTING.md
```

- **License:** Apache-2.0 (patent grant) ya MIT.
- **Repo hygiene:** `.env` gitignore, gitleaks + `npm audit` + Trivy CI mein, Dependabot, signed releases, SBOM, `SECURITY.md` mein responsible disclosure.
- **Naam:** “OpenWinScan” GitHub/npm/domain pe pehle check kar lo. Search mein “WinScan” naam ka ek alag explorer project dikha tha, confusion ho sakta hai.

**Roadmap:** v0.1 EVM tokens (BNB, ETH, Base, Polygon) + verify + webhooks + dashboard. v0.2 native coin via provider push + reconciliation. v0.3 TRON (xpub model same). v0.4 Solana (address model alag, xpub nahi chalta) aur TON (memo model).

## 14. Self-check

**Sabse kamzor hissa:** native coin detection aur RPC pe bharosa. Native ke liye provider push ya reconciliation chahiye. RPC trust ke liye 2+ providers aur bade amounts par cross-check. Ye dono Section 4 aur 8 mein hain, par v0.1 mein native sirf `/verify` + optional push hoga.

**Agla step:** `apps/core` ka poora code (scanner, router, outbox, API, migrations, tests). Pehle wala `server.mjs` prototype usi mein merge ho jayega.

note: isme mobile error type ja sakta hai use ignore kar do, tum prompt padho aur banao ek bar me.
