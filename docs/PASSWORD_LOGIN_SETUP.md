# 令狐复利社 · 会员中心：购买邮箱 + 密码登录（不发邮件）

Branch: `feat/email-login`. **Not merged to `main`, so nothing here is on the live site.**
This replaces the email-code login, which needed an email sender (Gmail Apps Script was blocked by Google; Resend needs a domain).
Chosen direction, 2026-12-25: members log in on the website and see their own library of Google Drive links.

## What members do

1. **First time.** 令狐 sends the member a personal activation link, `members/#activate=<token>`.
   The page shows their masked email (e.g. `li***@example.com`). They choose a password (at least 8 characters) and land straight in the library.
   The link works once and expires after about 30 days.
2. **Afterwards.** `members/`: purchase email + password → 「登录」.
3. **Forgot password.** The page says: contact 令狐 at gifsaint@gmail.com. 令狐 issues a new link (a reset link), and the member sets a new password.
4. Typing only an email never logs in and never sets a password. There is no self-service "send me a link".

## Backend

- `member-api` actions:
  - `password_login {email, password}`: checks the password with Supabase Auth (`/auth/v1/token?grant_type=password`) and returns the session.
    Unknown email, wrong password and "no password set yet" all get the same 401 message.
    Rate limits: 30 tries per IP per 15 min; 10 failed tries per email per 15 min.
  - `activation_info {token}`: checks a link without using it; returns the masked email and whether it is a first activation or a reset.
  - `activation_set_password {token, password}`: checks the link, checks the email is still a member, marks the link used atomically
    (`member_consume_activation`), sets the password, and returns a session so the member lands in the library.
    Rate limit: 20 failed activation attempts per IP per hour.
  - `status` / `library`: unchanged. Only an active member session gets pack links. RLS stays on with no browser policies, so the tables cannot be read directly.
  - `request_login` / `verify_code` (old email-code login): return 410 unless the secret `EMAIL_CODE_LOGIN_ENABLED=true` is set. No email is sent.
  - `login_config`: `{ ready: true, mode: "password", email_code_login: false }`.
- `library` adds `recent: true` to packs added after the first import (the 8 new packs).
- New table `public.member_activation_tokens`: stores only the SHA-256 hash of each token, with expiry, used and revoked times.
  Issuing a new link revokes older unused links of the same email. RLS forced, no policies, no anon/authenticated grants.
- The activation token is in the URL fragment, so it is not sent to the web server. The page removes it from the address bar.

## Owner script: issue links and add members

`scripts/members/member_admin.mjs` sends no email. Links are written to private files (mode 600) under
`/workspace/email-login-work/private/links`; the console shows only the masked email and the file path.

With the service-role key in `SUPABASE_SERVICE_ROLE_KEY`:

- `node scripts/members/member_admin.mjs list`: founding members, password set or not, open link or not.
- `node scripts/members/member_admin.mjs link <email> [--days 30]`: issue or reissue a link for an existing member.
- `node scripts/members/member_admin.mjs link-all-founding`: links for all active founding members.
- `node scripts/members/member_admin.mjs add <email> [--plan lifetime|membership] [--note "..."]`: add a new buyer to `member_founding` and issue a link.

Without the key, add `--sql` to `link` or `add`: the script writes the link file plus a SQL file (hashes only) that must be run in the Supabase SQL editor before the link works.

## Future Gumroad buyers

Self-service activation with a Gumroad license key exists but is off by default, see `SELF_ACTIVATION.md`. While it is off: when a new sale comes in, 令狐 checks the buyer's email, runs `add <email>`, and sends the activation link to the buyer personally (e.g. by email from his own Gmail, or WeChat). After that the buyer logs in with email + password.

## Go-live steps

1. Done 2026-12-25: migration `password_activation` applied on `linghu-hub-members`; `member-api` version 3 deployed (Verify JWT on).
2. Owner reviews the members page (login, activation, library) and approves going live.
3. Merge `feat/email-login` into `main` and publish the site (owner's decision).
4. Issue the activation links for the 5 founding members (`link-all-founding`) and let 令狐 send each link personally.
5. Later buyers: `add <email>`, then send the link.

## Tests

- `deno run -A tests/members/password_api_test.mjs`: member-api password + activation against mocks.
- `deno run -A tests/members/password_db_test.mjs`: migration, RLS and single-use consume on PGlite.
- `deno run -A tests/members/password_e2e_test.mjs`: browser flows, desktop + phone, mocked backend, real 51-pack titles.
- Older email-code tests still pass when run with the legacy path re-enabled (`EMAIL_CODE_LOGIN_ENABLED=true`, set inside those tests).
  `email_e2e_test.mjs` covers the old email-code page and no longer applies.
