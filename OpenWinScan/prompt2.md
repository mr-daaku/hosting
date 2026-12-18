# OpenWinScan Admin: complete visual redesign (one pass, presentation only)

Read this whole file, then redesign the entire UI in one go. Do not split it into parts and do not ask me anything first.

## What stays exactly as it is

Do not change behavior, data flow or security:
- `owsProxy`, `src/lib/ows.server.ts`, `ows-sign.ts`, `ows-format.ts`, `ows-demo.server.ts`, auth, `admin_users`, `claim_first_admin()`, audit log writes, the hooks and the tests.
- The only logic change allowed is section 6 (two extra whitelisted paths and one status card).
- Amounts stay strings in raw units and are formatted with the BigInt helpers.
- Existing routes, page names and API calls stay.

## 1. What is wrong today

The app is a stock dark shadcn sidebar: every page is the same grey rounded cards, one radius everywhere, small low-contrast text, IBM Plex everywhere, and nothing tells you at a glance whether deposits are being caught. This is a monitoring tool. The first question is always: is the scanner healthy right now? The design must answer that before anything else.

## 2. Direction: a control room for a blockchain ledger

Calm, dense, trustworthy. The memorable element is one thing only: the **block ribbon** (section 4). Everything else stays quiet and disciplined. No decorative gradients, no glow on every card, no entrance animation on every section.

### Tokens (replace the palette in `src/styles.css`, keep oklch values, keep the shadcn variable names)

| Role | Hex (convert to oklch) |
|---|---|
| Ink (background) | `#0A101D` |
| Surface (panels) | `#101A2E` |
| Raised (menus, drawers) | `#16233C` |
| Hairline border | white at 8% opacity |
| Text | `#E6EBF5`, muted `#8A97AE` |
| Signal (primary, links, focus) | `#22D3EE` |
| Confirmed / healthy | `#34D399` |
| Pending / lagging | `#FBBF24` |
| Failed / reorged | `#F87171` |

Also add a light theme with a toggle (default follows the system). Text contrast must pass WCAG AA in both.

### Type

Load fonts with `<link>` in `src/routes/__root.tsx` (never `@import` a remote URL):
- UI and headings: **Hanken Grotesk** (400, 500, 600, 700).
- Hashes, addresses, amounts, block numbers: **JetBrains Mono**, with `font-variant-numeric: tabular-nums` on every number.
- Scale: 12 / 13 / 14 (body) / 16 / 20 / 28 / 40. Page titles 28 semibold. Sentence case everywhere. No all-caps labels and no tiny tracked-out eyebrow text above headings.

### Shape and depth

Two radii only: 6px for controls and chips, 12px for panels. Depth comes from surface color and hairline borders, not shadows. Panels are not all the same: the Overview uses a few big areas, not a grid of identical cards.

## 3. App shell

- Sidebar 232px, grouped: **Monitor** (Overview, Deposits), **Manage** (Addresses, Webhooks, Chains & Tokens), **System** (Rescan, API Keys, Audit log, Security). Group titles are plain 12px muted text, sentence case.
- Brand mark from the SVG at the bottom of this file, wordmark `OpenWinScan` (Open regular, Win bold, Scan in Signal color).
- Top bar on every page: global search (paste an address, tx hash or user ref and jump to the match), a status pill (Live / Demo), a chain-health indicator (one dot per chain, green / amber / red), theme toggle, user menu.
- Command palette on Cmd+K / Ctrl+K using the existing `command.tsx`: go to any page, search, rescan, replay failed deliveries.
- Mobile: bottom-sheet menu, tables turn into stacked rows, no horizontal page scroll.
- Demo banner becomes a slim line in the top bar, not a big yellow strip.

## 4. Overview (the one hero moment)

Top to bottom:
1. **Status sentence** in 28px: for example "All 4 chains in sync" or "BNB is 38 blocks behind". Under it, small: updated 6s ago (auto refresh every 15s, pause when the tab is hidden).
2. **Block ribbon**, one row per chain, full width. Each row is the last 60 blocks as thin vertical cells, oldest left, newest right. Cell color = state: scanned (muted), pending deposit inside (amber), confirmed deposit inside (green), reorged (red outline). Row header shows chain name, head block, cursor, lag, confirmations. Hover a cell: block number, deposit count. When a new block is scanned the ribbon shifts left by one cell (150ms, the only automatic motion in the app; off under `prefers-reduced-motion`).
3. A narrow strip of four numbers: pending deposits, confirmed in 24h, failed deliveries, oldest pending age. Numbers are large and plain, no icons, no boxes. A number turns amber or red only when it needs attention, and clicking it opens the filtered list.
4. Two columns: left, deposits per hour (last 24h) as a clean bar chart with a hover readout; right, RPC providers as a compact list (name, latency, healthy dot, cooldown timer).
5. Recent deposits table (10 rows) with a "View all" link.

## 5. Other pages

- **Deposits**: one toolbar row (chain, status, asset, date range, search) with removable filter chips. Sticky table header, 40px rows. Status chip with a dot. Address and tx hash truncated in the middle (`0x1a2b…9f0e`) with copy-on-click and an explorer link. Amount in mono, right aligned, asset as a small letter badge. Row click opens a right drawer: timeline (detected, confirmed, webhook sent, acknowledged), raw values, delivery attempts, Redeliver.
- **Addresses**: search first, CSV drop zone as a secondary action, row count, validation errors listed per line.
- **Webhooks**: endpoint at the top with a health state (circuit closed / open), secrets with last rotated, delivery log as a table with a dead-letter tab and bulk replay.
- **Chains & Tokens**: each chain is a section with its confirmations (inline edit) and its token table. Disabled tokens look muted, not hidden.
- **Rescan**: a guarded form that shows a dry-run result before the real button is enabled.
- **API Keys**: secret shown once in a dialog with a copy button and an "I saved it" checkbox before closing.
- **Audit log**: filterable by actor and action, relative time with exact time on hover.
- **Auth page**: two columns on desktop. Left is a quiet brand panel with a static ribbon illustration; right is the sign-in form (large inputs, clear errors, show password). Single column on mobile.

## 6. Scanner status (small logic addition)

Add one status card to the Overview top bar area and a "Run now" button for admins.
- Whitelist in `src/lib/ows-policy.ts`: `GET /v1/scanner` (action `scanner.read`) and `POST /v1/scanner/kick` (action `scanner.kick`, audited).
- `GET /v1/scanner` returns `{ running, started_at, last_tick_at, per_chain: [{ chain, last_tick_at, error? }] }`.
- Show "Scanner running, last tick 4s ago" in green, amber after 60s without a tick, red with "Stopped" and the Run now button after 3 minutes.
- Add matching sample data in demo mode and keep demo writes refused.

## 7. Details that make it feel finished

- Skeletons shaped like the real content, not spinners. Empty states say what to do next in one sentence and offer the button. Error states say what failed and give Retry.
- Toasts use the same verb as the button ("Replay queued", "Secret rotated").
- Focus rings visible, all controls reachable by keyboard, tables are real tables with proper headers.
- Respect `prefers-reduced-motion` everywhere.
- Keep the bundle light: no new heavy chart library, use the existing `chart.tsx` (recharts).
- Keep all existing tests passing and update any that depend on changed copy.

## Brand mark (save as `public/favicon.svg` and use in the shell)

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <rect width="256" height="256" rx="56" fill="#0B1220"/>
  <polygon points="128,50 195.5,89 195.5,167 128,206 60.5,167 60.5,89" fill="#0F1B33" stroke="#22D3EE" stroke-width="10" stroke-linejoin="round"/>
  <circle cx="128" cy="128" r="34" fill="none" stroke="#22D3EE" stroke-width="4" opacity="0.5"/>
  <path d="M128 128 L128 94 A34 34 0 0 1 157.4 111 Z" fill="#22D3EE" opacity="0.5"/>
  <circle cx="128" cy="128" r="10" fill="#34D399"/>
  <circle cx="128" cy="50" r="7" fill="#34D399"/>
  <circle cx="195.5" cy="167" r="7" fill="#34D399"/>
  <circle cx="60.5" cy="167" r="7" fill="#34D399"/>
</svg>
```
