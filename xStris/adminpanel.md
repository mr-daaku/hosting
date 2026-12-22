# Task: Make xStris Admin (Windows) v0.1.2 actually usable

## Context
`admin-desktop/` is the local Windows admin app for xStris.
- Host: .NET 8 (`Program.cs`), listens only on http://127.0.0.1:47821
- UI: React 19 + TypeScript + Vite (`frontend/`)
- Backend: this project's `POST /api/public/admin`
- Auth: RSA-3072 CNG key `xStris-Admin-Local-Key-v1` + password + optional TOTP
- README status: compiles with .NET 8 SDK, never run on Windows

I am not comfortable with this codebase. Explain every step in simple Hinglish.

## Step 0: Audit first (no code changes yet)
1. Compare `frontend/src` and `RequestValidation.cs` with the real backend admin endpoint.
   List every action/resource as: working / missing in backend / missing in UI.
2. Explain how the admin public key gets registered on the backend, and whether one is
   already registered. Quote the real file names you checked.
3. Give me the plan and wait for my OK.

## Step 1: Run on Windows
- Set ContentRootPath to `AppContext.BaseDirectory`, so `appsettings.json` and `wwwroot`
  load even when the exe is started from another folder.
- `run.ps1` must rebuild the UI when source changed (now it keeps a stale `wwwroot`).
- `package.ps1` reads `..\..\VERSION`; make sure that file exists in the repo.
- `build.ps1` must check for Node 20+ and .NET 8 SDK, stop on any failed command,
  and print a clear message.
- Show a readable error dialog for bad config or port 47821 already in use.

## Step 2: First-time setup
- Write `docs/ADMIN_WINDOWS_SETUP.md` and `docs/ADMIN_AUTHENTICATION.md` (create or update):
  install, build, key setup, password setup, TOTP enrol, daily use, lost-PC recovery.
- Only if no key is registered yet: add a separate `scripts/setup-key.ps1` that I run once.
  It creates a non-exportable RSA-3072 key and prints only the public key and key ID.
  It must never overwrite an existing key. Tell me exactly where to paste the public key.

## Step 3: UI polish
- Simple, clean dashboard; dark and light theme; works on a 1366x768 laptop.
- Every table: loading, empty, error + retry states, search, pagination where the backend supports it.
- Money actions (withdrawal decide, ledger adjust, fee set): show a clear summary before submit.
- One short line of help text on each section saying what it does.
- Split large files (`main.tsx`, `modules.tsx`) into one file per section.

## Security rules (do not break)
- Loopback only; keep Host, Origin and launch-token checks.
- Keep the native Windows confirmation dialog and challenge signing for protected actions.
- Never store password, session or private key on disk. No secrets in code.
- The app itself never creates, replaces or exports the key.
- No manual deposit credit.
- Do not add new signed actions without asking me.

## Done when
- `scripts\build.ps1` succeeds on a clean Windows 10/11 PC.
- Sign-in works and each section loads real data or a clear empty state.
- You give me a test checklist, and say honestly what you could not test.

# xStris Wallet frontend v0.1.2: kya hai, kya hona chahiye

Ye list built (minified) files padh ke bani hai. App chala ke test nahi kiya.

## A. Abhi kya hai
| Screen | Kaam |
|---|---|
| Home `/` | Total balance, hide balance, currency (USDT/USD/INR/EUR), assets, test-mode/maintenance notice |
| Asset | Har network ka alag balance, activity |
| Deposit | Asset + network chuno, address, QR, minimum deposit, status |
| Withdraw | Address check/scan, fees, review, status, sandbox mode |
| Send / Receive | xStris ID ya @username se internal transfer, payment link |
| Cheque | Create, claim, cancel/refund |
| Invoice | Create, pay, cancel |
| Giveaway | Create, join, winners server pe |
| Rewards | xStx points, daily check-in, tasks |
| Market | Coin prices, search |
| Swap | Sirf quote, swap band |
| Buy | Coming Soon |
| History, Search, Image (share card), Settings, Support, Legal | Maujood |

Login: verified Telegram account (Cloudflare Turnstile check bhi).

## B. Adhoora
- Buy: payment partner chahiye.
- Swap: execution nahi hai.
- Airdrop: Coming Soon. Channel join verify nahi hota.
- Withdrawal: sandbox/disabled states hain, real payout backend pe confirm karna hai.
- Legal documents draft hain, lawyer review nahi hua.

## C. Jo hona chahiye (suggestion)
1. App lock: PIN / Telegram biometric.
2. Withdrawal address book + naye address pe confirm step.
3. Referral system.
4. Hindi language option.
5. History mein filter aur CSV export.
6. Transaction detail page (status, network, tx hash, explorer link).
7. Login sessions/security activity.

## D. Lovable prompt (copy-paste)

```
This is xStris Wallet, a Telegram Mini App. Improve the existing app; do not rebuild it
and do not remove any working screen or flow.

Step 0 (no code yet): audit every screen (home, asset, deposit, withdraw, send, receive,
cheque, invoice, giveaway, rewards, market, swap, buy, history, search, share image,
settings, support, legal). Report each as working / partial / broken, with the real
backend action behind it. Explain in simple Hinglish, then wait for my OK.

Step 1: fix broken and partial flows. Every screen needs loading, empty, error + retry
states, double-tap protection on money actions, safe areas, Telegram BackButton,
dark and light theme.

Step 2: add, one at a time, asking me before each:
- App lock with PIN and Telegram BiometricManager (verified server-side where possible)
- Withdrawal address book with extra confirmation for a new address
- History filters, CSV export, transaction detail page with explorer link
- Referral system with server-side anti-abuse checks
- Hindi + English
- Security activity page

Keep "Coming Soon" for Buy, Swap and Airdrop until I give a provider and rules.
Never fake balances, prices or success states.

Security rules:
- Verify Telegram initData on the server for every session.
- Balances, fees, limits, rewards and giveaway draws are calculated only on the server.
- Money actions are idempotent and use a ledger; no negative balances.
- Row level security on all tables; no secrets or private keys in the frontend.
- No real withdrawals are enabled without my explicit approval.

After each step give me a test checklist and say what you could not test.
```
