# 令狐复利社 · 会员中心 部署与维护说明

Branch: `feat/member-area` (not merged to `main`, so the member area is not on the live site).

Backend status (2026-12-23): deployed on Supabase project `linghu-hub-members` (ref `jvmnkduemptuyrjwzuyp`, ap-southeast-1, free tier).
Migrations `member_area` and `member_settings` applied, 43 packs loaded, Edge Function `member-api` deployed (Verify JWT ON).
`assets/member-config.js` on this branch holds the project URL and publishable key.
Still open: the two Gumroad product_ids are not set yet (activation and password reset fail closed until then), and
**Confirm email is ON** in Auth (`mailer_autoconfirm: false`), so new registrations currently wait for a confirmation email.

## What members will do

1. Open `https://gifsaint.github.io/linghu-hub/members/` (the site's 「会员登录」 buttons point here on this branch).
2. 注册 with an email + password, then 登录. No confirmation email is needed (see Auth settings below).
3. 激活会员: paste the **Gumroad license key** from their Gumroad receipt or from the product content page in the Gumroad library.
   Lost key: https://gumroad.com/license-key-lookup emails the receipt (with the key) to the purchase email, so only the buyer can get it.
4. The member library lists every published pack, newest first, with search and category filters. New packs appear automatically.
5. 忘记密码: enter the account email + the license key already bound to that account + a new password. No email is sent.

Why license keys: typing a buyer's email proves nothing. A license key is only visible to the buyer (receipt, download page, or sent by Gumroad to the purchase email).

## Why no email sending is needed

Supabase's built-in email sender only delivers to the Supabase organization's own team members and is limited to
2 messages per hour (Supabase docs "Send emails with custom SMTP", updated Dec 19, 2026). Production email would need
custom SMTP (Resend, SES, Postmark, ...). This design avoids email entirely: confirmation is off, and password reset uses the license key.
If later you want "reset by email", set up custom SMTP and add the standard reset flow.

## One-time setup (owner)

1. **Supabase project** (free tier): create/choose a project. Note the Project URL and the publishable (anon) key.
2. **Database**: SQL editor → paste and run `supabase/migrations/20261223000100_member_area.sql`, then
   `supabase/migrations/20261223000200_member_settings.sql`. (Both already applied on `linghu-hub-members`.)
3. **Auth settings** (Authentication → Sign In / Providers → Email):
   - Email provider: enabled.
   - **Confirm email: OFF** (otherwise Supabase tries to send a confirmation mail, which the default sender will not deliver to members).
   - Minimum password length: 8.
4. **Edge Function**: deploy `supabase/functions/member-api/index.ts` together with `supabase/functions/_shared/membership_logic.js`.
   Dashboard: Edge Functions → Deploy a new function → name it exactly `member-api`, include both files and keep the relative path `../_shared/membership_logic.js`.
   **Verify JWT** can stay ON (default, current deployment). Before login the page sends the publishable key as the Bearer token
   (forgot password); the gateway accepts publishable keys for this check, and requests with no header or a bad token are rejected.
   The function itself checks the user's token with Supabase Auth for every action except password reset, and treats any API key as "not logged in".
5. **Gumroad license keys**: for both products (rsidll monthly/annual, xaeolo lifetime) open the product's Content page → Insert → **License key**.
   Gumroad then also generates keys for all previous purchases; buyers find theirs on the download page / receipt.
   While editing, the License key block shows the **product_id**.
6. **Gumroad product_ids**: stored in the protected table `public.member_settings` (browsers cannot read or change it;
   only the Edge Function's service role and the owner can). Set both with one SQL statement in the SQL editor:

   ```sql
   update public.member_settings
   set value = case key
     when 'gumroad_product_id_membership' then '<product_id of rsidll>'
     when 'gumroad_product_id_lifetime'   then '<product_id of xaeolo>'
   end
   where key in ('gumroad_product_id_membership', 'gumroad_product_id_lifetime');
   ```

   The function re-reads the settings within 60 seconds. While either value is empty, activation and password reset
   return 「会员激活功能正在配置中，暂时无法验证许可证密钥，请稍后再试或联系令狐。」 and nothing is verified with Gumroad.
   Optional function secrets (Edge Functions → Secrets): `ALLOWED_ORIGINS` (default `https://gifsaint.github.io`),
   `RECHECK_HOURS` (default 6: how often a member's status is re-checked with Gumroad).
7. **Import packs** (keep the output outside the repo, it contains the Drive links):
   `python3 scripts/members/packs_sql.py --vault /path/to/linghu-member-vault.html --out ~/member-packs-seed.sql`
   then paste `~/member-packs-seed.sql` into the SQL editor.
8. **Frontend config**: put the Project URL and publishable key into `assets/member-config.js` and bump `?v=` in `members/index.html` (done on this branch, `?v=2`).
   While these are empty, `members/` shows "会员中心正在接入中" and links to the Gumroad library.
9. Test on the branch preview / locally, then merge to `main` when ready (owner's decision).

## Adding a new pack later

`python3 scripts/members/packs_sql.py --add --title "标题" --category "分类" --desc "介绍" --folder "<Drive 文件夹链接>" --zip "<ZIP 链接>" --out ~/new-pack.sql`
then paste `~/new-pack.sql` into the SQL editor. Or add a row directly in Table editor → `member_packs`.
Hide a pack without deleting it: set `published = false`.

## Upgrading an existing pack

Update the existing row by its original `slug`. Never use `packs_sql.py --add` for an upgrade: it derives the slug from the title and overwrites `pack_date` and `sort_order`.
Each update sheet includes a version (`pack_version`, e.g. `v2.0`) and an update date (`pack_updated_on`). Keep `pack_date` as the first-release date; sorting does not change.
See [PUBLIC_CATALOG.md](PUBLIC_CATALOG.md).

## Owner controls

- See members: `select * from public.member_overview;`
- Move a key to another account / let a member re-bind: delete the row in `member_licenses`.
- Manual grant or block: insert into `member_overrides (user_id, access)` with `grant` or `block`.

## Access rules implemented

- Membership is verified server-side with Gumroad `POST /v2/licenses/verify` (`increment_uses_count=false`).
- Lifetime: active unless refunded, chargeback, open dispute, disabled key or revoked access.
- Subscription: Gumroad fills `subscription_cancelled_at` / `subscription_ended_at` / `subscription_failed_at` with the membership END date
  (not the day cancellation was requested) and clears them on renewal, so a cancelled member keeps access until the paid period ends.
- Status is re-checked at most every 6 h when the member opens the library. If Gumroad is unreachable, the last known status is trusted for up to 72 h, then access closes.
- One license key binds to one site account.
- Tables have RLS enabled with no policies for anon/authenticated, and grants revoked: the browser cannot read packs or keys directly.

## Tests

- `node tests/members/logic_db_test.mjs` — logic unit tests + migration/RLS/seed on PGlite (local Postgres in WASM).
- `deno run -A tests/members/api_test.mjs` — the real Edge Function against mocked Supabase + Gumroad.
- `deno run -A tests/members/e2e_test.mjs` — browser flows (desktop + mobile) against the same mocks.

Real-project checks (2026-12-23, test accounts created in the database and deleted afterwards):
anonymous visitor, registered non-member, expired and refunded test members got no pack links from member-api
(401 / 403) or by direct REST calls to any member table (401 / 403, permission denied); the active test member
received all 43 packs through member-api. Even the active member cannot read the tables directly.
While the product_ids were unset, activation and password reset failed closed with the Chinese message above.
