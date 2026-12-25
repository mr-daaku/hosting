note: src/hooks/use-mobile.tsx(4,35): error TS2686: {link}

yese error aane par tum sirf : ke bad wala yani link ya text ko dekhoge, dusra kuch ignore kar doge.

# MASTER PROMPT: Telegram Mini App "Refer & Task, Earn SHIB INU"

Build this complete app using Lovable Cloud (database, server/edge functions, secrets, scheduled jobs). Build all phases in section 14. Do not leave placeholders, mock data or "coming soon" screens. UI language: English. Mobile-first, Telegram theme aware, dark by default.

Reference code (read it if you can open it; if this prompt and the reference differ, this prompt wins):
- TON scan: https://github.com/mr-daaku/hosting/blob/main/OminiAiBot/ton-scan.js
- BEP20 scan: https://github.com/mr-daaku/hosting/blob/main/OminiAiBot/bsc-scan.js
- BSC wallet derivation and sweep: https://github.com/mr-daaku/hosting/blob/main/MiniMicroAi/wd-bsc.mjs
- Common system design: https://github.com/mr-daaku/hosting/tree/main/Common_System
Never copy any API key that is hardcoded in those files.

## 1. Secrets (server only, never VITE_, never logged, never sent to client)
Ask me for these with the secure secret input:
- BOT_TOKEN: Telegram bot token
- ADMIN_ID: 9281778013
- WALLET: BIP39 mnemonic (12/24 words) used to derive all BSC addresses
- NODEREAL_API: full NodeReal BSC mainnet URL including my key
- TON_DEPOSIT_ADDRESS: my TON wallet address for GRAM and TON USDT
- TONCENTER_API_KEY: optional; code must work without it (throttle to 1 request/second)
- WEBHOOK_SECRET: random string for Telegram webhook
- CRON_SECRET: random string protecting scheduled jobs

## 2. Security rules
- Identify users ONLY from Telegram initData, HMAC-verified on the server with BOT_TOKEN (reject if auth_date older than 24h; 1h for money actions). Never trust a user id from the client. If BOT_TOKEN is missing, fail closed.
- Outside Telegram show "Open in Telegram" only.
- RLS ON for every table with no client policies. All access goes through server functions.
- Every balance change happens in one Postgres function: row lock + balance update + ledger row, idempotent. Balances can never go negative.
- Validate every input with zod. Rate limit claim, verify, create, deposit-check and withdraw actions.
- Admin = verified Telegram id equals ADMIN_ID, checked on the server on every admin call.

## 3. Database (with indexes)
- users: tg_id bigint PK, username, first_name, referrer_id, referral_paid bool, shib numeric(36,4), usdt numeric(20,6), wallet_index int UNIQUE, checkin_day int, last_checkin date, banned bool, created_at
- ledger: id, user_id, currency, amount, type, ref UNIQUE, created_at
- required_channels: id, chat_id, title, link, active
- tasks: id, creator_id, link, title, type (bot|channel|group|other), chat_id, check_join bool, target int, done int, price_usdt, reward_shib, status (active|paused|completed|blocked), pause_reason, created_at
- task_completions: task_id, user_id, started_at, completed_at, UNIQUE(task_id,user_id)
- deposits: id, user_id, chain (bsc|gram|ton_usdt), tx_hash, log_index, amount, usdt_value, status, created_at, UNIQUE(chain,tx_hash,log_index)
- withdrawals: id, user_id, address, amount_shib, fee_shib, status (pending|sending|paid|rejected|review), raw_tx, tx_hash, idempotency_key UNIQUE, created_at, paid_at
- settings (key, value), scan_state (chain, cursor), locks (name, until)

Indexes: users(referrer_id); partial tasks(created_at desc) WHERE status='active'; tasks(creator_id, created_at desc); task_completions(user_id, task_id); ledger(user_id, created_at desc); deposits(user_id, created_at desc); withdrawals(user_id, created_at desc); partial withdrawals(created_at) WHERE status IN ('pending','sending','review'). Sequence for wallet_index starting at 1.

## 4. Admin-editable settings (defaults)
referral_reward 3000 SHIB; task_reward 500 SHIB; price_per_member 0.002 USDT; min_members 100; max_members 100000; checkin_rewards [100,200,300,400,500,600,1000]; min_withdraw 50000 SHIB; withdraw_fee 5000 SHIB; auto_pay_enabled true; auto_pay_max 500000 SHIB; daily_payout_cap 5000000 SHIB; min_deposit 0.1 USDT.

## 5. App open and force join
- One `init` server function returns everything for first paint: user, balances, join status, check-in state, first 20 tasks, settings.
- The "Join our channels" screen appears ONLY if the user has not joined at least one active required channel. Already joined users never see it (no flash of it either).
- It lists only the missing channels with Join buttons and a "Verify" button (getChatMember: creator, administrator, member, or restricted with is_member=true).
- Cache a successful check for 10 minutes. The bot must be admin in required channels. If Telegram returns an error for one channel, skip that channel and alert the admin instead of locking users out.

## 6. Referral
- Link: https://t.me/<bot_username>?startapp=<tg_id>. Get bot_username from getMe (cache it). Also accept /start <tg_id>.
- Referrer is set only when the user is brand new, never self, never changed later.
- Referrer gets referral_reward once, after the new user has passed the required-channel check (immediately if there are no required channels). Send the referrer a bot notification.
- Home header has an "Invite" button (copy/share link, invite count, total earned).

## 7. Navigation: exactly 3 tabs: Wallet, Home (center, default), Create
### Home
Top: daily check-in, 7 day boxes (100,200,300,400,500,600,1000 SHIB). One claim per UTC day; missing a day restarts at day 1; after day 7 restart. Server enforced.
Below: public tasks (admin and user created), newest first, paginated 20 at a time, with type tag, reward and progress. Hide tasks that are completed, paused, full, created by this user, or already done by this user.
Task flow:
- check_join task: "Join" opens the link with Telegram.WebApp.openTelegramLink, then "Check" verifies membership on the server, then credits.
- other tasks: "Start" records started_at and opens the link; "Claim" is allowed by the server only 10 seconds later.
- Completion is one atomic RPC: lock task, require status active and done < target, insert completion (unique), credit reward, done+1, mark completed when done = target.

### Create
Top: USDT balance with a "Deposit" shortcut.
Form:
1. Link (only link field). On paste, debounce 500ms and call `inspectLink` to show title, photo initial and a type tag.
2. "Check join" switch: visible only for channel and group.
3. Members: number, default 100, min 100, max 100000, validated on client AND server. Show live cost = members x price_per_member.
4. Create button.
Link detection (server, via Bot API; accept only http/https/tg links):
- t.me/<name> where name ends with "bot", or with ?start / ?startapp = bot
- public t.me/<username>: getChat: channel = channel; group or supergroup = group
- private invite link (t.me/+... or joinchat): tag "private"; the Bot API cannot read these. If the user wants Check join, show one extra field "Chat ID" (-100...), then use getChat on it and set type from the result. Without chat id treat as "other".
- any other valid URL = other
When Check join is ON: verify with getChatMember(chat_id, bot_id) that our bot is administrator BEFORE creating. If not, show steps "Add @<bot> as admin, then tap Check again" and do not create or charge. For private links with a chat id, also require that the creator is an admin of that chat.
Creation is one atomic RPC: check USDT balance, deduct cost, insert task, ledger row, idempotency key.
Below the form: "My Tasks" with progress, status and reason.

### Pause and resume
- If membership verification fails because the bot is no longer admin or cannot access the chat, set the task to paused (reason shown), credit nothing, and notify the creator by bot message.
- Also pause immediately on a my_chat_member update that removes the bot's admin rights.
- A normal "user has not joined" result must NOT pause the task.
- A Telegram 429 or network error must NOT pause the task.
- Creator taps "Resume": re-check bot is admin; only then status returns to active. No extra charge.
- Only check_join channel/group tasks use this logic; all other types skip it.

### Wallet
Shows SHIB balance and USDT balance, Deposit (USDT balance only), Withdraw (SHIB only), and history with status and explorer links.

## 8. Deposits (3 methods, all credit the USDT balance)
### A. USDT BEP20
- On first opening, assign users.wallet_index from the sequence (1, 2, 3...). Store ONLY the index. Address = derive m/44'/60'/0'/0/{index} from WALLET (ethers v6). Index 0 is reserved as the hot/pay wallet and is never given to a user.
- Show address, QR (generated on the client), network warning, "I have paid, check" button.
- Scan with NodeReal `nr_getTransactionByAddress` (category ["20"], addressType "to", order desc, follow pageKey). Credit only: contract 0x55d398326f99059fF775485246999027B3197955 (18 decimals), successful receipt, at least 15 confirmations, amount >= min_deposit.

### B. GRAM (TON native coin)
- Shared TON_DEPOSIT_ADDRESS + unique memo "SB<tg_id>" (copy buttons for both, warn that memo is required).
- Scan TonCenter v2 getTransactions (incoming only, 9 decimals, text comment = memo, ignore bounced/zero).
- Convert to USDT at the live price (try GRAMUSDT, then TONUSDT on public tickers, cache 60s). If no price is available, keep the deposit pending; never guess.

### C. USDT on TON
- Same address and memo.
- Scan TonCenter **v3** `/jetton/transfers` with owner_address = our address, direction=in, jetton_master = EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs, 6 decimals. Read the comment from the decoded forward payload. Ignore aborted transfers. Never trust a token by its symbol (v2 alone is not enough for jettons).

### Scanning rules
Scheduled job every 1 minute (CRON_SECRET) with cursors in scan_state, plus the manual check button (1 per 15s per user). BSC: scan users who opened the deposit page in the last 30 minutes every run, and rotate through all other addressed users in small batches. TON: one shared scan, paginate until the cursor. Unique constraint prevents double credit. Unknown memo goes to an admin review list.

## 9. SHIB withdrawals (BSC BEP20)
- Token: Binance-Peg SHIB on BNB Smart Chain 0x2859e4544C4bB03966803b044A93563Bd2D0DD4D, 18 decimals. Verify symbol() and decimals() on chain before the first payout.
- Form: BEP20 address (checksum validated), amount (>= min_withdraw), shows fee and net amount. One open withdrawal per user.
- Request is one atomic RPC: deduct SHIB, insert withdrawal.
- Auto pay when auto_pay_enabled and amount <= auto_pay_max and daily cap not exceeded; otherwise wait for admin approve/reject (reject refunds).
- Payout worker: single flight using a row in `locks`; pay from index 0 of WALLET (needs SHIB + BNB for gas). Check token and gas balance first. SIGN the transaction, SAVE raw_tx and tx_hash, THEN broadcast. A retry rebroadcasts the same raw_tx only. Unknown result = status review, never blind resend. Confirm receipt before marking paid.
- Notify user with the bscscan link. Alert admin on low SHIB or BNB.
- Keep private keys in memory only.

## 10. Admin panel (visible only to ADMIN_ID)
Stats; required channels add/remove; all settings from section 4; create admin tasks (free, no USDT charge); block/delete tasks; approve/reject/check withdrawals; deposits and review list; ban users; broadcast (queued, max 25 msg/s); hot wallet address with SHIB and BNB balances; "Set webhook" button.
Sweep tool (same idea as wd-bsc.mjs): collect USDT from user deposit addresses (index >= 1) to index 0, topping up gas BNB from index 0 only when needed, in small resumable batches, with a confirm step.

## 11. Bot
Webhook verifies the secret_token header (WEBHOOK_SECRET), ignores duplicate update_id, returns 200 fast.
The bot replies ONLY to /start (welcome text + "Open App" web_app button, keeping the referral parameter). No other commands and no replies to other messages. It still processes my_chat_member updates silently (needed for pause).
setWebhook allowed_updates: ["message","my_chat_member"].

## 12. Performance (top priority)
- Instant shell and skeletons; one `init` call, no request waterfalls.
- TanStack Query with cache and optimistic UI; prefetch other tabs; lazy load Wallet, Create and Admin; load ethers only on the server.
- Cache global data (settings, channels, task list) for 15-60s in server memory. Never share-cache balances.
- Do not wait for Telegram notifications or chain calls inside user requests (queue or background them).
- Timeouts and backoff on every external call; respect Telegram retry_after.
- No heavy animation libraries, system fonts, small images. Target interactive under 1.5s on mobile 4G.
- Every button: disabled + spinner while running, clear success/error toast.

## 13. Required CSS and Telegram setup
Add this exact code to `src/style.css` (if the project's global stylesheet has a different name such as src/styles.css, add it there):

```css
#lovable-badge { display: none !important; }
.safe-bottom {
  padding-bottom: calc(max(env(safe-area-inset-bottom, 0px), var(--tg-safe-area-inset-bottom, 0px)) + 0.75rem);
}
```
Apply .safe-bottom to the bottom navigation and bottom sheets. Load telegram-web-app.js, call ready() and expand(), use viewport-fit=cover.

## 14. Build order (finish and test each before the next)
1. Database, indexes, RPCs, auth, webhook /start.
2. Force join, referral, Home, daily check-in, task completion.
3. Create task, link detection, admin check, pause/resume.
4. Deposits (3 methods).
5. Withdrawals, payout worker, admin panel, sweep.
6. Test and report: double-click claim and create never double-credit or double-charge; referral pays once; bot not admin blocks creation; removing admin pauses the task; same tx never credited twice; fake token ignored; payout retry never pays twice; no secret in the client bundle.
At the end list the secrets still missing and the manual steps I must do in BotFather.
