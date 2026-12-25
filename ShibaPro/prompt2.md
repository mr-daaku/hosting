# SHIBA PRO: PROMPT 2 (update the existing app)

Update the app built from the first prompt. Keep all existing data, balances, secrets and security rules. Where this file conflicts with the first prompt, this file wins. Do not rewrite unrelated working code. Attached: Shiba Pro logo, and (if attached) the reference admin zip `ominiaibot-main`.

## 0. Working rules (mandatory)
- Work in the order of section 11. After each step, TEST it before starting the next.
- Never say "fixed" without evidence. For each item report: cause found, what changed, how tested, result (PASS / FAIL / NOT TESTED).
- Anything you cannot test yourself (real Telegram client, real deposit, wallet app) mark NOT TESTED and give me exact steps to test it.

## 1. FIRST: fix BEP-20 USDT deposit ("The network is busy. Try again in a moment")
This error appears only for BEP-20. Do not just rewrite the message.
1. Find where that text is produced and log the real underlying error (server logs and admin only; never log keys).
2. Check each possible cause and report which one it was:
   - NODEREAL_API may hold either a full URL or only the key. Support both: if it starts with "http" use it as is, else use https://bsc-mainnet.nodereal.io/v1/<key>. Trim spaces and quotes.
   - WALLET mnemonic missing/invalid, or address derivation crashing in the server runtime.
   - wallet_index not assigned (sequence or permission error).
   - Wrong RPC parameters. Use: method nr_getTransactionByAddress, params [{category:["20"], address, addressType:"to", order:"desc", maxCount:"0x64"}]; follow pageKey.
   - NodeReal rate limit, HTTP error, JSON-RPC error, or timeout from scanning too many users inside one request.
3. The "check" button scans ONLY that user's address, with a 10s timeout and 2 retries with backoff.
4. Fallback if NodeReal's method fails: eth_getLogs for the USDT Transfer event filtered by the user's address, in small block ranges with a saved cursor.
5. Credit rules stay: contract 0x55d398326f99059fF775485246999027B3197955, 18 decimals, parse hex with BigInt, successful tx, 15 confirmations, minimum deposit. Deduplicate by (chain, tx_hash, user_id), summing transfers in one tx, so both scan methods can never credit twice.
6. UI states: "No new deposit yet", "Found, waiting confirmations (n/15)", "Credited X USDT", or a real error with a reference code.
7. Admin > Settings > Health: "Test BEP-20 scan" button showing secret present (yes/no), derived address for index 1, latest block, and provider error text with keys removed.

## 2. Brand and design
- Name everywhere: **Shiba Pro** (title, splash, bot /start text, TonConnect manifest). Use the attached logo; store it as WebP.
- Before designing, follow the UI UX Pro Max method: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill (accessibility, 44px touch targets, one SVG icon set (Lucide), no emoji as icons, loading feedback, reduced motion). Ignore any gold/yellow or purple palette it suggests.
- Remove ALL yellow/gold. Premium dark red theme as CSS tokens (no raw hex inside components):
  background #0B0709, surface #171013, raised #211519, primary #E11D2E, primary-deep #8F0E22, soft accent #FFB4B8, text #FFF7F5, muted text #B9A5A8, border rgba(255,255,255,.10), success #22C55E.
- Red gradient balance cards, subtle glow, 16-24px radius, consistent 4/8px spacing, skeletons, designed empty and error states, short press animations and haptic feedback.
- System font stack or one self-hosted font. No render-blocking web fonts.

## 3. Floating glassmorphism navigation
Four tabs in one single row, in this order: **Home, Friends, Create, Wallet**.
- Floating pill 12px from the sides, above the bottom safe area; translucent background, backdrop-filter blur(20px) saturate(160%) with solid fallback; thin light border; soft shadow.
- Lucide icon + label; active tab has a sliding red gradient pill. Never wraps to two lines, even at 320px.
- Page content has enough bottom padding that nothing hides behind it. Hide it on sub-pages, admin and when the keyboard is open.
- Remove the Invite button from the top of Home; referral now lives in Friends.

## 4. Pages, tabs and sub-tabs
- **Home:** balance header, daily check-in, then tasks with filter chips: All, Channel, Group, Bot, Other.
- **Friends:** sub-tabs Invite (link, Copy, Share, reward amount, how it works) and My Friends (count, earned, paginated list with status).
- **Create:** sub-tabs Create Task and My Tasks (progress, status, pause reason, Resume).
- **Wallet:** both balances and buttons to SEPARATE full pages with Telegram BackButton: /wallet/deposit, /wallet/withdraw, /wallet/history (history sub-tabs: Deposits, Withdrawals, Earnings). The deposit page has method tabs: USDT BEP20, GRAM, USDT on TON.

## 5. Join channels screen
Full-screen premium page: logo, "Join to continue", progress (1 of 3 joined), one card per channel (photo, title, member count, red Join button, green check when joined), sticky "I have joined, Verify" button in the safe area. Show it only when something is not joined.

## 6. Task preview with image
- `inspectLink` returns title, photo, chat id, member count and type, shown in a preview card. The user confirms it before Create.
- Public channel/group: getChat, getChatMemberCount, photo via getFile. NEVER send a Telegram file URL to the browser because it contains BOT_TOKEN: download on the server, convert to WebP (a WASM encoder that works in the server runtime), save to public storage, store that URL in tasks.image_url.
- Bots and invite links that the Bot API cannot read: read og:title and og:image from the public t.me page (server side, only t.me hosts, size and time limits). Show "ID / members not available" instead of inventing them.
- Task title = channel/group/bot name. Store title, image_url, chat_id, member_count with the task.
- Home loads images lazily in the browser from the saved URL, fixed size to avoid layout shift, letter avatar fallback.
- All app images are WebP (convert PNG/JPG on upload). Exception: TonConnect manifest icon must be a 180x180 PNG.

## 7. TON wallet connect (GRAM and USDT on TON only)
- Use @tonconnect/ui-react with /tonconnect-manifest.json served from our domain; set twaReturnUrl to our Mini App link so the user returns to the app.
- Flow: Connect wallet > enter amount (min checked) > Deposit > wallet opens with the transaction filled > user pays > returns > app scans automatically every 5s for up to 3 minutes (also on visibility change) > credit and toast.
- GRAM: send to TON_DEPOSIT_ADDRESS with a text comment payload = user memo.
- USDT: resolve the sender's USDT jetton wallet (TonCenter v3 /jetton/wallets), send a jetton transfer (op 0x0f8a7ea5, 6 decimals) to our address with forward_ton_amount 1 nanoTON and the memo in forward_payload, about 0.05 TON attached for gas, excess back to the sender.
- Credit ONLY from the server scanner, never from the wallet's success response. Keep manual address + memo as a second option.

## 8. Full screen and mobile cleanup
- On start: ready(), expand(), requestFullscreen() if isVersionAtLeast('8.0') (handle fullscreen_failed), disableVerticalSwipes() where supported. Match header and background color to the theme.
- Use 100dvh / viewportStableHeight and both safeAreaInset and contentSafeAreaInset; re-apply on change events so content never sits under Telegram's Close/menu buttons. In fullscreen give a minimum top padding even if the inset reports 0 (happens on some older Android).
- Review the global stylesheet, remove unused styles and development badges. Keep:
```css
.safe-bottom {
  padding-bottom: calc(max(env(safe-area-inset-bottom, 0px), var(--tg-safe-area-inset-bottom, 0px)) + 0.75rem);
}
```
- Lovable badge / promotional element: turn it off with the official project setting if my plan allows. If it does not, remove any CSS that hides it and place it inside the safe area so it never covers the navigation or buttons.
- Long press must not show the app URL: disable contextmenu and dragstart; CSS -webkit-touch-callout:none and user-select:none (keep inputs, addresses and memos selectable/copyable); in-app navigation uses buttons or handlers instead of exposed anchor previews; external links use openLink/openTelegramLink.
- Test widths 320, 360, 390, 430 and desktop (centered max 480px column).

## 9. Admin panel
- Fix the admin **Wallet** page not opening: reproduce it, find the real error, fix it. Add an error boundary and per-card error + retry so one failed RPC never blanks the page.
- Match the reference zip's admin features and behaviour, in the Shiba Pro design, grouped as tabs with sub-tabs:
  - Dashboard: total/new/banned users, deposits and withdrawals today and all time, profit, SHIB in circulation, pending withdrawals (sum in SQL).
  - Users: search (ID, username, name); detail with balances, wallet index, deposit address, memo, referrals; add/remove balance; freeze/unfreeze with reason; manual deposit by tx hash (never credits twice); ban/unban; Suspicious accounts with bulk ban.
  - Money > Withdrawals (Pending, Paid, Rejected): global open/close, view account, freeze, auto pay, mark paid with tx hash, reject with or without refund, delete old records.
  - Money > Frozen, Deposits (filter by user), Check Deposit (inspect any address, show credited or not).
  - Money > Autopay: on/off, max amount, max paid count, minimum total deposit.
  - Money > Wallet: hot wallet address, SHIB and BNB balance, sweep.
  - Broadcast: All users, and Single user.
  - Settings: all app values, TON address, memo prefix, required channels, admins (ADMIN_ID is owner and cannot be removed), Connect bot, Health.
- **Withdrawal system:** same user and admin flow as the reference, but pay SHIB BEP20 instead of USDT. New request sends every admin a bot message with buttons: Auto payment, Paid, Reject, Reject + refund (verify the clicking user is admin). Post paid proof to the payment channel with masked ID. Webhook allowed_updates: message, callback_query, my_chat_member. The bot still replies to no command except /start.
- Do NOT copy this from the reference: on a payout error it returns the withdrawal to pending even if the transaction may already be sent. Keep sign > save raw_tx and hash > broadcast; unknown result = "review", never blind resend.

## 10. Broadcast
- Single user tab: Telegram ID or @username search with user preview, HTML message, one image URL (https png, jpg, jpeg, webp), multiple inline buttons (label + https/t.me URL, add rows and several per row, reorder, delete), live preview, Send test to me, Send, and the exact Telegram error on failure.
- If Telegram rejects the image URL (common with webp), download on the server and upload it as a file, converting if needed. Block private-network URLs; max 5 MB.
- Message longer than 1024 characters with an image: send image first, then text with buttons.
- All-users broadcast uses a resumable queue, max 25 msg/s, honours retry_after, shows sent/failed/blocked.

## 11. Order and tests
1. BEP-20 fix: index assigned once; address stable; wrong token ignored; same tx twice credits once.
2. Admin Wallet fix.
3. Theme, logo, full screen, safe areas, navigation, pages and tabs.
4. Join screen, task preview images.
5. TON Connect.
6. Admin parity, withdrawals, broadcast.
7. Final: build passes, no console errors, no secret in the client bundle, double tap never double-charges, screenshots at 360px of every page, and the PASS / FAIL / NOT TESTED table.
