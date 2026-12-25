#!/usr/bin/env node
// 令狐复利社 member admin: issue personal activation links and add members. Sends no email.
//
// Needs the project's service-role (secret) key in the environment variable SUPABASE_SERVICE_ROLE_KEY.
// Never commit or print that key. Links and passwords are never printed: each link is written to a
// private file (mode 600) and only the file path is shown.
//
// Usage (run from anywhere):
//   node scripts/members/member_admin.mjs list
//       Show founding members, whether they have set a password, and whether an open link exists.
//   node scripts/members/member_admin.mjs link <email> [--days 30] [--out <dir>]
//       Issue (or reissue) a personal activation link for an existing member. Older unused links of that
//       email stop working. If the member already has a password, the link is a password-reset link.
//   node scripts/members/member_admin.mjs link-all-founding [--days 30] [--out <dir>]
//       Issue links for every active founding member (one private file per member).
//   Add --sql to link / add to work without the key: the script writes the link to a private file and a SQL file
//   (token hashes only) that must then be run in the Supabase SQL editor before the link works.
//   node scripts/members/member_admin.mjs add <email> [--plan lifetime|membership] [--note "..."] [--days 30] [--out <dir>]
//       Add a new member (e.g. a new Gumroad buyer, checked by hand) to the founding-member list and issue a link.
//       If the email is already listed, it is re-activated and gets a new link.
//
// Default output dir: /workspace/email-login-work/private/links

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SB_URL = (process.env.SUPABASE_URL || "https://jvmnkduemptuyrjwzuyp.supabase.co").replace(/\/$/, "");
const KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
const SITE = process.env.MEMBER_SITE_URL || "https://gifsaint.github.io/linghu-hub/members/";

function die(m) { console.error("错误：" + m); process.exit(1); }

const args = process.argv.slice(2);
const SQL_MODE = args.includes("--sql");
if (!KEY && !SQL_MODE) die("请先在环境变量 SUPABASE_SERVICE_ROLE_KEY 里提供项目的 service role 密钥，或加 --sql 只生成 SQL 文件（再用 Supabase SQL editor 执行）。");
const cmd = args[0];
const opt = (name, d) => { const i = args.indexOf("--" + name); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const positional = args.slice(1).filter((a, i, arr) => !a.startsWith("--") && !(i > 0 && arr[i - 1].startsWith("--")));
const DAYS = Math.max(1, Math.min(90, Number(opt("days", "30")) || 30));
const OUT = path.resolve(opt("out", "/workspace/email-login-work/private/links"));

const H = { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" };
const sqlText = [];
const lit = (v) => v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'";
async function db(p, init = {}) {
  const r = await fetch(SB_URL + "/rest/v1/" + p, { ...init, headers: { ...H, ...(init.headers || {}) } });
  const t = await r.text();
  let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  if (!r.ok) die("数据库请求失败 " + r.status + " " + (typeof d === "string" ? d : JSON.stringify(d)));
  return d;
}
const norm = (e) => String(e || "").trim().toLowerCase();
const mask = (e) => { const at = e.indexOf("@"); return at < 1 ? "" : e.slice(0, Math.min(2, at)) + "***" + e.slice(at); };
const looksLikeEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;

async function founding(email) {
  const rows = await db("member_founding?email=eq." + encodeURIComponent(email) + "&select=email,active,plan");
  return rows[0] || null;
}
async function passwordState(email) {
  const rows = await db("rpc/member_password_state", { method: "POST", body: JSON.stringify({ p_email: email }) });
  return rows[0] || null;
}

async function issueLink(email, label) {
  const token = crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  const ps = await passwordState(email);
  const purpose = ps && ps.has_password ? "reset" : "activate";
  const now = new Date().toISOString();
  // older unused links of this email stop working
  await db("member_activation_tokens?email=eq." + encodeURIComponent(email) + "&used_at=is.null&revoked_at=is.null", { method: "PATCH", body: JSON.stringify({ revoked_at: now }) });
  const expires = new Date(Date.now() + DAYS * 86400e3).toISOString();
  await db("member_activation_tokens", { method: "POST", body: JSON.stringify({ email, token_hash: hash, purpose, expires_at: expires }) });
  const link = SITE.replace(/#.*$/, "") + "#activate=" + token;
  fs.mkdirSync(OUT, { recursive: true, mode: 0o700 });
  fs.chmodSync(OUT, 0o700);
  const file = path.join(OUT, email.replace(/[^a-z0-9]+/g, "_") + "-" + now.replace(/[:.]/g, "-") + ".txt");
  const text = [
    "令狐复利社会员 · " + (purpose === "reset" ? "重设密码链接" : "激活链接") + (label ? " · " + label : ""),
    "会员邮箱：" + email,
    "有效期至：" + expires + "（UTC），只能使用一次",
    "",
    link,
    "",
    "发给会员时可以这样写：",
    "这是你的会员专属" + (purpose === "reset" ? "重设密码" : "激活") + "链接，打开后设置你自己的密码，就会直接进入会员资料库。以后用购买邮箱和密码登录。链接只能用一次，请不要转给别人。",
    "",
  ].join("\n");
  fs.writeFileSync(file, text, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  console.log((purpose === "reset" ? "已生成重设密码链接" : "已生成激活链接") + "：" + mask(email) + " → " + file);
  return file;
}

// --sql mode: no key needed. Writes the SQL (hashes only, never the link) to a private file to run in the SQL editor.
async function sqlFounding(email) {
  sqlText.push("-- check: select email, active, plan from public.member_founding where email = " + lit(email) + ";  -- must return one active row before running the inserts below");
}
async function sqlIssue(email) {
  const token = crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  sqlText.push("update public.member_activation_tokens set revoked_at = now() where email = " + lit(email) + " and used_at is null and revoked_at is null;");
  sqlText.push("insert into public.member_activation_tokens (email, token_hash, purpose, expires_at) select " + lit(email) + ", " + lit(hash) + ", case when exists (select 1 from public.member_password_state(" + lit(email) + ") s where s.has_password) then 'reset' else 'activate' end, now() + interval '" + DAYS + " days' where exists (select 1 from public.member_founding f where f.email = " + lit(email) + " and f.active);");
  writeLinkFile(email, token, "");
}
function writeLinkFile(email, token, label) {
  const link = SITE.replace(/#.*$/, "") + "#activate=" + token;
  fs.mkdirSync(OUT, { recursive: true, mode: 0o700 });
  fs.chmodSync(OUT, 0o700);
  const now = new Date().toISOString();
  const file = path.join(OUT, email.replace(/[^a-z0-9]+/g, "_") + "-" + now.replace(/[:.]/g, "-") + ".txt");
  fs.writeFileSync(file, ["令狐复利社会员 · 专属激活 / 重设密码链接" + (label ? " · " + label : ""), "会员邮箱：" + email, "有效期：生成后 " + DAYS + " 天，只能使用一次", "", link, "", "发给会员时可以这样写：", "这是你的会员专属链接，打开后设置你自己的密码，就会直接进入会员资料库。以后用购买邮箱和密码登录。链接只能用一次，请不要转给别人。", ""].join("\n"), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  console.log("链接已写入（未显示）：" + mask(email) + " → " + file);
}
function writeSqlFile() {
  fs.mkdirSync(OUT, { recursive: true, mode: 0o700 });
  const file = path.join(OUT, "apply-" + new Date().toISOString().replace(/[:.]/g, "-") + ".sql");
  fs.writeFileSync(file, "-- activation links: run in the Supabase SQL editor. Contains only token hashes.\nbegin;\n" + sqlText.join("\n") + "\ncommit;\n", { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  console.log("SQL 已写入（只含哈希）：" + file + "。执行后链接才生效。");
}

async function main() {
  if (cmd === "list") {
    const rows = await db("member_activation_overview?select=*");
    for (const r of rows) console.log([mask(r.email), r.founding_active ? "有效" : "已停用", r.plan, r.password_set ? "已设置密码" : "未设置密码", r.open_link ? "有未使用的链接" : "无未使用链接", r.last_link_issued_at || ""].join(" | "));
    console.log("共 " + rows.length + " 位");
    return;
  }
  if (SQL_MODE && ["link", "add"].includes(cmd)) {
    const email = norm(positional[0]);
    if (!looksLikeEmail(email)) die("请提供正确的邮箱。");
    if (cmd === "add") {
      const plan = opt("plan", "lifetime");
      if (!["lifetime", "membership"].includes(plan)) die("--plan 只能是 lifetime 或 membership。");
      sqlText.push("insert into public.member_founding (email, active, plan, source, note) values (" + lit(email) + ", true, " + lit(plan) + ", 'owner_verified', " + lit(opt("note", null)) + ") on conflict (email) do update set active = true, plan = excluded.plan, updated_at = now();");
    } else await sqlFounding(email);
    await sqlIssue(email);
    writeSqlFile();
    return;
  }
  if (SQL_MODE) die("--sql 只支持 link 和 add。");
  if (cmd === "link") {
    const email = norm(positional[0]);
    if (!looksLikeEmail(email)) die("请提供正确的邮箱。");
    const f = await founding(email);
    if (!f) die("这个邮箱不在会员名单里。新会员请用 add。");
    if (!f.active) die("这个会员已被停用（active = false），不生成链接。");
    await issueLink(email);
    return;
  }
  if (cmd === "link-all-founding") {
    const rows = await db("member_founding?active=is.true&select=email&order=created_at.asc");
    for (const r of rows) await issueLink(norm(r.email));
    console.log("共生成 " + rows.length + " 个链接，保存在 " + OUT);
    return;
  }
  if (cmd === "add") {
    const email = norm(positional[0]);
    if (!looksLikeEmail(email)) die("请提供正确的邮箱。");
    const plan = opt("plan", "lifetime");
    if (!["lifetime", "membership"].includes(plan)) die("--plan 只能是 lifetime 或 membership。");
    const note = opt("note", null);
    const f = await founding(email);
    if (!f) await db("member_founding", { method: "POST", body: JSON.stringify({ email, active: true, plan, source: "owner_verified", note }) });
    else await db("member_founding?email=eq." + encodeURIComponent(email), { method: "PATCH", body: JSON.stringify({ active: true, plan, ...(note ? { note } : {}) }) });
    console.log((f ? "会员已在名单中，已确认有效：" : "已加入会员名单：") + mask(email));
    await issueLink(email);
    return;
  }
  console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).slice(0, 20).join("\n"));
}
main().catch((e) => die(e.message));
