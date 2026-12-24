# xStris — Master Build Prompt (v0.3.0)

Paste this whole document into Lovable as one message. Read it fully, then
build in one pass without stopping between sections for confirmation.

This project already exists in Lovable (TanStack Start + Lovable Cloud /
Supabase, see `AGENTS.md`, `roadmap.md`, `docs/PROMPT2_STATUS.md`). This
prompt replaces the old standalone-Node/Cloudflare-admin plan with what the
project is actually built on, and finishes the features that are currently
blocked.

---

## 0. Hard rules — do not violate these

1. **The Mini App only runs inside Telegram.** There is no email/password
   sign-in and no public website account. Opening the URL outside Telegram
   must show an "Open in Telegram" screen and nothing else — no preview
   data, no demo balances.
2. **The only identity proof is Telegram's signed `initData`, verified
   server-side with the bot token.** Never trust `initDataUnsafe`, a
   client-supplied Telegram ID, or any header the client can set itself.
3. **No deceptive token approvals, permits, or "verification" signatures
   that give the backend standing access to a user's external wallet.**
   This was already true in `AGENTS.md` and stays true. The two
   wallet-connect-to-earn onboarding tasks from earlier prompts are
   **dropped entirely** — do not build them, do not reference
   `Permit2.html`, do not add a TON Connect / WalletConnect "connect and
   sign" reward flow. If a user needs to get funds in, that's the normal
   deposit flow in §6.
4. **Never invent credentials, balances, prices, or test results.** If a
   provider or chain isn't configured, the feature shows "Not available
   yet" — never a fake success.
5. **Don't touch `supabase/migrations/` or `drizzle/` by hand** — ask
   Lovable's schema tool to make the change, per `AGENTS.md`.
6. **The admin panel is a separate, later build — not part of this
   prompt.** Don't add an in-app `/admin` route beyond what already exists
   as a blocked preview. (A follow-up prompt will ask Lovable to scaffold
   a local-only admin app; nothing here depends on it.)

---

## 1. Secrets already configured — use these, don't ask for them again

```
TELEGRAM_BOT_TOKEN
TELEGRAM_WEBHOOK_SECRET
TURNSTILE_SITE_KEY
TURNSTILE_SECRET_KEY
EVM_ACCOUNT_XPUB
TRON_ACCOUNT_XPUB
BTC_LEGACY_XPUB
SOL_PUBLIC_KEY
TON_CENTER_API
WALLET_PAY_SHEED
LOVABLE_CRON_SECRET
LOVABLE_API_KEY
```

`WALLET_PAY_SHEED` may hold legacy raw wallet material. Never read, log, test,
export, or sign with it. Treat withdrawal signing as unavailable until a
real signer is wired in later — see §7.

### New secrets to add now

```
NODEREAL_API_1
NODEREAL_API_2
NODEREAL_API_3
```
(More can be added the same way — `NODEREAL_API_4`, `_5`, etc. The pattern
is open-ended, not fixed at three.)

Build a small credential-rotation helper: try `NODEREAL_API_1` first; on a
rate-limit or expired-key response, move to the next configured key and
retry; keep a record of which key is currently "good" so you don't retry a
known-dead one on every request; alert the admin Telegram ID when **all**
configured keys are failing, not on a single failure.

---

## 2. Chains — only build what the configured providers actually cover

NodeReal (MegaNode) is EVM/REST infrastructure. It does **not** provide
Solana, TON, TRON, or Bitcoin access. So, with the secrets above:

| Chain | Provider | Status |
|---|---|---|
| BNB Smart Chain | NodeReal (rotating keys) | Build fully |
| Ethereum | NodeReal (rotating keys) | Build fully |
| Base | NodeReal (rotating keys) | Build fully |
| TON | `TON_CENTER_API` | Build fully |
| Solana | `SOL_PUBLIC_KEY` only | Build read/deposit-detection only — see note below |
| TRON | `TRON_ACCOUNT_XPUB`, no scanning provider set | **Keep disabled.** Show "Not available yet." Don't guess a provider. |
| Bitcoin | `BTC_LEGACY_XPUB`, no scanning provider set | **Keep disabled.** Show "Not available yet." Don't guess a provider. |
| GRAM | requested but unverified (not a confirmed TON-related asset) | **Keep disabled** per the original rule — don't fabricate a contract or treat it as a TON-native token |

**Solana note:** `SOL_PUBLIC_KEY` is one address, not an extended key — it
cannot derive a unique per-user address. Until a real multi-address or
memo-routed deposit solution is configured, Solana deposits should use a
shared address with a required memo/reference per user (clearly labelled
as such in the UI), or stay disabled if that can't be built safely. Do not
claim per-user HD addresses exist for Solana.

If TRON or Bitcoin scanning is added later, the natural providers are
something like TronGrid for TRON and a Bitcoin indexer (e.g. an Esplora/
mempool-style API) for BTC — add their keys the same way NodeReal's are
added, under their own setting names, when actually supplied.

---

## 3. Telegram-only authentication

- Backend endpoint verifies `initData`: compute
  `secret_key = HMAC_SHA256(key="WebAppData", data=TELEGRAM_BOT_TOKEN)`,
  then check the data-check-string's HMAC against the `hash` field, and
  reject `auth_date` older than ~5 minutes.
- On first valid sign-in, create the user row (Telegram ID, username,
  first name) and a session; on later sign-ins, just issue a session.
- Telegram username can change or be missing — never use it as a stable
  identity key, only `telegram_id`.
- The frontend shows the "Open in Telegram" gate whenever
  `window.Telegram.WebApp.initData` is empty — this gate is presentation
  only, never a security boundary, so it must not expose any real data or
  API call before the backend has verified `initData`.

Webhook endpoint (`/telegram/webhook`) checks
`X-Telegram-Bot-Api-Secret-Token` against `TELEGRAM_WEBHOOK_SECRET` before
processing anything, and deduplicates `update_id` so a retried webhook
delivery can't trigger a financial action twice.

---

## 4. Navigation and pages (already scaffolded — finish wiring these to real data)

Five-tab bottom nav: **Market · Swap · Home · Buy · xStris**, Home is the
default and the center tab.

Existing routes to wire to live data instead of blocked previews:
`index` (home), `market`, `swap`, `buy`, `rewards`, `asset/$symbol`,
`deposit`, `withdraw`, `payments` (send/receive/cheque/invoice/giveaway —
check how these are currently split across this route), `activity`
(history), `settings`.

Home: total balance card (default valuation currency USDT; also support
USD, INR, EUR as display-only conversions — switching currency never
changes a real balance), hide/show balance toggle, available/pending/
reserved breakdown, asset list with network badges, recent activity,
pull-to-refresh, proper empty/loading/offline states.

---

## 5. Ledger and money rules

- PostgreSQL (Supabase) is the only source of truth for balances.
  `NUMERIC`, never floating point.
- Append-only ledger: every balance change writes a ledger entry in the
  same transaction as the balance update.
- Every money-creating request requires an idempotency key; a repeat
  request with the same key returns the original result, never repeats
  the action.
- Row Level Security: users can read their own rows only; all writes to
  money tables go through backend functions, never directly from the
  client.
- Buckets: available, pending, reserved, frozen — all `CHECK (>= 0)`.

**Internal send:** resolve recipient by xStris ID or username, confirm
identity before showing the amount step, debit/credit in one transaction
with the two users' rows locked in a fixed order to avoid deadlocks.

**Cheques / invoices / giveaways:** reserve the full amount up front;
store a hash of any redemption token, never the plaintext; atomic claim
transactions; refund only what's unclaimed on expiry/cancellation.

---

## 6. Deposits and withdrawals

**Deposit:** derive a watch-only address per user from `EVM_ACCOUNT_XPUB`
(shared across BNB Smart Chain, Ethereum and Base, since they're all EVM —
keep asset/network accounting separate per chain even though the address
is shared) using a standard path like `m/44'/60'/0'/0/{wallet_index}`.
Scanner polls via the NodeReal rotation helper, tracks a checkpoint per
chain, waits for the chain's required confirmations, re-checks the block
is still canonical, then credits once — keyed on
`(chain, tx_hash, log_index)` so a re-scan or duplicate event can never
double-credit. Never credit from a user-submitted hash, screenshot, or
unverified webhook alone.

**Withdrawal:** require destination validation and a minimum amount; move
`available → reserved`; **any withdrawal with a USD value over $1.00 goes
to manual review** (do not auto-approve on missing or stale price data);
actual signing/broadcasting stays unavailable until a real signer is
configured — show the request, validation, and review workflow, but do
not fake a completed send. Never release `reserved` funds on an uncertain
broadcast result without reconciling against the chain first.

---

## 7. What stays "Coming soon" in this pass

Swap execution, fiat Buy, xStx airdrop (keep check-in/tasks/points as
internal promotional points, not a deployed token), custom TON token
listing. Build the UI and the blocked/disabled state honestly; don't wire
real execution behind any of these yet.

---

## 8. Telegram bot

Commands: `/start`, `/app`, `/help`, `/support`, `/channel`, `/security`.
`/start` registers the user (idempotent on `telegram_id`) and replies with
an Open App button (`web_app` button, not a link) plus Official Channel
and Help buttons. No emojis anywhere in bot messages or the UI. Bot sends
notifications for deposits, withdrawal state changes, payments received,
cheque claims, invoice payments, and giveaway results — queued through an
outbox table so a Telegram outage doesn't block money operations, with
retry/backoff.

---

## 9. Cloudflare Pages — static export only

Cloudflare Pages must host **only the built frontend**, even if the whole
repository (frontend, Supabase functions, migrations, docs) is connected
to it. The project already produces a working static export — match that
shape:

- A client-only static bundle: `index.html`, an `assets/` folder, no
  server entry, no Worker file. (This is different from the Nitro/
  Cloudflare-Worker SSR target the dev config mentions — for Cloudflare
  Pages specifically, export the prerendered static client, the same way
  the existing `xStris-main-frontend` build was produced.)
- Include an `_redirects` file with `/*  /index.html  200` so client-side
  routing survives a hard refresh on any path.
- Include an `_headers` file with at least:
  ```
  /*
    X-Content-Type-Options: nosniff
    Referrer-Policy: strict-origin-when-cross-origin
    Permissions-Policy: camera=(), microphone=(), geolocation=()
  /assets/*
    Cache-Control: public, max-age=31536000, immutable
  /index.html
    Cache-Control: no-cache
  ```
- **Cloudflare Pages project settings:**
  - Build command: `npm run build` (confirm the exact static-export
    script name in `package.json` once you've set this up — it should
    produce only the static client output, not the server bundle).
  - Build output directory: whatever that build actually writes (check
    after running it locally once — for a Vite/TanStack Start client
    build this is typically a `dist` or `dist/client`-style folder; use
    the real one, don't guess blindly).
  - Root directory: repository root (so the whole repo can stay
    connected — Pages only publishes the output directory above, nothing
    else in the repo is served).
  - No environment variables containing a private key, service-role key,
    or bot token go here — only `VITE_`-prefixed public values
    (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`,
    `VITE_SUPABASE_PROJECT_ID`, `VITE_TURNSTILE_SITE_KEY`).

Supabase Edge Functions (auth verification, ledger, deposit scanner,
withdrawal review, bot webhook, cron jobs) stay on Lovable Cloud — Pages
never hosts any of that.

---

## 10. Finish by reporting

List what's actually working vs. still blocked and why (name the missing
provider/credential, don't just say "pending"), the real Cloudflare Pages
build command and output directory you ended up using, and the webhook
URLs (no secrets in them). Don't claim production readiness — withdrawal
signing, TRON/BTC scanning, and the local admin app are explicitly out of
scope for this pass.
