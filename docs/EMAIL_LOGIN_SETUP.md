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

## How the backend decides (updated 2026-12-24: founding members, Gmail sender)

- **Founding members without a Gumroad token.** `public.member_founding` holds purchase emails the owner verified by hand
  (from the Gumroad "You made a sale" emails). An active row counts as a valid lifetime membership for `request_login`,
  `status` and `library`, with or without a Gumroad token. The five founding lifetime buyers were checked against their
  Gumroad sale emails and inserted directly in the database. They are not in any migration or commit.
- **Other buyers.** With `GUMROAD_ACCESS_TOKEN`, Gumroad is checked as described above. Without the token, an email that is
  not an active founding member gets the same generic answer and no login email, and a logged-in non-member gets 403.
- **Withdrawing access.** `update public.member_founding set active = false where email = '...';` closes access for that
  founding member (unless Gumroad confirms a purchase or the owner grants access). An owner `block` in
  `member_overrides` always wins.
- **Email sender.** `member-api` uses the Gmail Apps Script sender when `APPS_SCRIPT_URL` and `APPS_SCRIPT_SECRET` are set,
  otherwise Resend. It sends at most `APPS_SCRIPT_DAILY_LIMIT` (default 80) login emails per rolling 24 h through Gmail,
  counted in `public.member_mail_log`, to stay under Gmail's daily sending quota.

## Secrets (Edge Functions → Secrets)

| Secret | What | Needed? |
|---|---|---|
| `APPS_SCRIPT_URL` | URL of the deployed Apps Script web app (`https://script.google.com/macros/s/.../exec`) | one sender: this pair |
| `APPS_SCRIPT_SECRET` | long random shared secret, same value as the script property `SHARED_SECRET` (at least 32 characters) | one sender: this pair |
| `RESEND_API_KEY` | Resend API key (alternative sender) | or this pair |
| `LOGIN_EMAIL_FROM` | verified Resend sender, e.g. `令狐复利社 <members@your-domain>` (needs a domain the owner controls) | or this pair |
| `GUMROAD_ACCESS_TOKEN` | Gumroad API access token with `view_sales`; only needed so buyers who are not on the founding list can log in | optional |

Optional: `MEMBER_SITE_URL` (default `https://gifsaint.github.io/linghu-hub/members/`), `ALLOWED_ORIGINS` (default `https://gifsaint.github.io`), `RECHECK_HOURS` (default 6), `APPS_SCRIPT_DAILY_LIMIT` (default 80).

While no sender is configured, `request_login` returns 「会员登录功能正在配置中……」 and the page shows a notice pointing to the Gumroad library.

## Gmail sender: deploy the Apps Script web app

Files: `supabase/apps-script/Code.gs` and `supabase/apps-script/appsscript.json`. The script runs as the owner, uses only
the send-mail scope (`script.send_mail`, cannot read the mailbox), sends only the fixed login email, accepts only
`secret`, `to`, `code`, `link`, and accepts a login link only if it starts with
`https://gifsaint.github.io/linghu-hub/members/#login_token=`. No Gmail app password is used.

1. Sign in to the Google account whose Gmail should send the login emails. Open https://script.google.com and click 「New project」.
2. Rename the project, e.g. 「令狐会员登录邮件」. Replace the contents of `Code.gs` with `supabase/apps-script/Code.gs`.
3. Project Settings (gear) → tick 「Show "appsscript.json" manifest file in editor」. Open `appsscript.json` and replace it with `supabase/apps-script/appsscript.json`. Save.
4. Project Settings → Script Properties → 「Add script property」: name `SHARED_SECRET`, value = a new random string of at least 32 characters (e.g. 64 hex characters). Save. Keep this value private.
5. 「Deploy」 → 「New deployment」 → type 「Web app」. Description optional. 「Execute as」: **Me**. 「Who has access」: **Anyone**. Deploy.
6. Google asks for authorization: choose the account → if 「Google hasn't verified this app」 appears, 「Advanced」 → 「Go to … (unsafe)」 → Allow. The consent screen lists only 「Send email as you」.
7. Copy the 「Web app URL」 (ends in `/exec`).
8. In Supabase (project linghu-hub-members) → Edge Functions → Secrets, add `APPS_SCRIPT_URL` = that URL and `APPS_SCRIPT_SECRET` = the same value as `SHARED_SECRET`.
9. If the script is edited later, use 「Deploy」 → 「Manage deployments」 → edit → Version 「New version」, so the `/exec` URL stays the same.

Note: consumer Gmail accounts can send about 100 emails a day through Apps Script (Google Workspace about 1,500).

## Go-live checklist

1. Done 2026-12-24: applied `20261224000100_email_login.sql` and `20261224000200_founding_members.sql` on `linghu-hub-members`; deployed the new `member-api`; inserted the five verified founding buyers.
2. Deploy the Apps Script sender (steps above) and set `APPS_SCRIPT_URL` + `APPS_SCRIPT_SECRET`.
3. Give the owner a way to receive a login email for the test: add the owner's own email to `member_founding`, or add an owner `grant`.
4. End-to-end test with the owner's own email only, never a buyer's email.
5. Merge `feat/email-login` to `main` (owner's decision).
6. Optional later: `GUMROAD_ACCESS_TOKEN` so future buyers who are not on the founding list can log in automatically.

## Tests

- `deno run -A tests/members/email_api_test.mjs` — function against mocked Supabase, Gumroad Sales API and Resend.
- `deno run -A tests/members/email_unconfigured_test.mjs` — fails closed without secrets.
- `deno run -A tests/members/email_e2e_test.mjs` — browser flows, desktop + mobile.
- `deno run -A tests/members/email_db_test.mjs` — logic unit tests + migration/RLS on PGlite (needs `/workspace/member-login/pgtest` deps: `npm ci` there).
- `deno run -A tests/members/founding_apps_script_test.mjs` — founding members without a Gumroad token + Apps Script sender, mocked.
- `node tests/members/apps_script_test.mjs` — Apps Script sender checks with stubbed MailApp.

`api_test.mjs` and `e2e_test.mjs` test the earlier license-key design and no longer apply.

## Owner controls

- See email-login members: `select * from public.member_email_overview;`
- Founding members: `select email, active, verified_at from public.member_founding;`
- Manual grant or block: `member_overrides (user_id, access)` with `grant` or `block`.
