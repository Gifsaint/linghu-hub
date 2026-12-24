# 令狐复利社 · 会员中心：购买邮箱登录

Branch: `feat/email-login` (from `feat/member-area`). **Not merged to `main`, so nothing here is on the live site.**
This replaces the earlier license-key + password design, as approved by the owner on 2026-12-24.

## What members do

1. Open 「会员登录」 → `members/`.
2. Enter only the email used to buy on Gumroad, click 「发送登录邮件」.
3. The page always answers: 「如果这个邮箱购买过会员，登录邮件已发送……」 (same answer for members and non-members).
4. Open the email: type the 6-digit code, or click 「登录会员资料库」 (one-click link).
5. The member library lists all published packs, newest first, with search and category filters.

No registration, no password, no license key. The Gumroad products do not need license keys enabled.

## How the backend decides

`member-api` (Supabase Edge Function) on `request_login`:
- Looks up the email in Gumroad `GET /v2/sales?email=...` (needs a seller access token with `view_sales`).
- Keeps sales of the membership products only: `rsidll` (monthly / annual) and `xaeolo` (lifetime). The free starter pack `fspvvi` does not count.
- Rejects refunded, charged-back, open-dispute and access-revoked sales. A won dispute stays valid.
- Subscription: reads `GET /v2/products/rsidll/subscribers?email=...`. `cancelled_at` / `ended_at` / `failed_at` are the membership end times, so a cancelled member keeps access until the paid period ends. If no subscriber record is returned, falls back to the sale's `ended` / `dead` / `subscription_end_date`.
- If any purchase is valid: creates the Supabase Auth user if missing (confirmed, no password), generates a one-time code + token hash with the admin `generate_link` API (this sends no email itself), and sends the email through Resend.
- If sending fails, the answer is still the generic message, so a failure cannot reveal that the email bought.
- Limits: 20 login requests per IP per hour; per email 5 per hour and at most one email per 60 seconds. Only hashes of IP and email are stored in `member_attempts`.

After login, `status` / `library` re-check Gumroad by the logged-in user's email when the stored status is older than `RECHECK_HOURS` (default 6). If Gumroad is unreachable, the last known status is trusted for up to 72 h, then access closes. Unpaid, refunded, expired and blocked accounts get 403 and no pack links. Owner overrides in `member_overrides` (`grant` / `block`) still apply.

The browser clears the library, account email and stored session on logout, and whenever the logged-in user changes.

## Required secrets (Edge Functions → Secrets)

| Secret | What | Status on 2026-12-24 |
|---|---|---|
| `GUMROAD_ACCESS_TOKEN` | Gumroad API access token with `view_sales` | missing |
| `RESEND_API_KEY` | Resend API key | missing |
| `LOGIN_EMAIL_FROM` | verified sender, e.g. `令狐复利社 <members@your-domain>` | missing |

Optional: `MEMBER_SITE_URL` (default `https://gifsaint.github.io/linghu-hub/members/`), `ALLOWED_ORIGINS` (default `https://gifsaint.github.io`), `RECHECK_HOURS` (default 6).

While any required secret is missing, `request_login` returns 「会员登录功能正在配置中……」 and the page shows a notice pointing to the Gumroad library.

## Go-live checklist (not done yet)

1. Owner provides the Gumroad token and the email sender (Resend account + API key + a domain the owner controls, verified in Resend; `github.io` cannot be verified).
2. Apply `supabase/migrations/20261224000100_email_login.sql` on `linghu-hub-members`.
3. Deploy `member-api` with `_shared/membership_logic.js` and `_shared/email_login_logic.js`.
4. Set the three secrets.
5. End-to-end test with the owner's own email only (a test purchase or owner grant), never a buyer's email.
6. Merge `feat/email-login` to `main` (owner's decision).

## Tests

- `deno run -A tests/members/email_api_test.mjs` — function against mocked Supabase, Gumroad Sales API and Resend.
- `deno run -A tests/members/email_unconfigured_test.mjs` — fails closed without secrets.
- `deno run -A tests/members/email_e2e_test.mjs` — browser flows, desktop + mobile.
- `deno run -A tests/members/email_db_test.mjs` — logic unit tests + migration/RLS on PGlite (needs `/workspace/member-login/pgtest` deps: `npm ci` there).

## Owner controls

- See email-login members: `select * from public.member_email_overview;`
- Manual grant or block: `member_overrides (user_id, access)` with `grant` or `block`.
