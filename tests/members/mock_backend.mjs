// Local mock of Supabase (GoTrue auth + PostgREST) and Gumroad license verification.
// Used only by tests. Data is in memory. PostgREST filters support the small subset member-api uses.
import http from "node:http";

export function startMock({ port = 0 } = {}) {
  const state = {
    users: [],          // {id,email,password}
    tokens: {},         // token -> user id
    licenses: [], packs: [], overrides: [], attempts: [],
    gumroad: {},        // key -> {product, status, body}
    gumroadDown: false,
    gumroadDownKeys: [], // keys whose verification fails with 503
    confirmEmail: false, // true: public sign-ups stay unconfirmed and get no session (Supabase "Confirm email" on)
    settings: [
      { key: "gumroad_product_id_membership", value: "" },
      { key: "gumroad_product_id_lifetime", value: "" },
    ],
    seq: 1,
    // purchase-email login
    sales: [],          // Gumroad Sales API v2 rows
    subscribers: {},    // product permalink -> [subscriber rows]
    salesDown: false,
    salesCalls: [],
    links: {},          // hashed_token -> {email, otp, used}
    otps: {},           // email|otp -> hashed_token
    sentEmails: [],     // captured Resend requests
    resendFail: false,
    linkSeq: 1, emailStatus: [],
    founding: [], mailLog: [], earlyAccess: [], guides: [],
    activation: [],       // member_activation_tokens
    appsScript: [],       // captured Apps Script sender requests
    appsScriptFail: false,
  };
  const uuid = () => "00000000-0000-4000-8000-" + String(state.seq++).padStart(12, "0");
  // supabase-js checks that access tokens look like JWTs, so mock tokens are unsigned JWT-shaped strings.
  const b64u = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const mkTok = (uid) => b64u({ alg: "HS256", typ: "JWT" }) + "." + b64u({ sub: uid, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600, n: Math.random() }) + ".mocksig";

  const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS" };
  function send(res, status, body, headers = {}) {
    res.writeHead(status, { "Content-Type": "application/json", ...CORS, ...headers });
    res.end(body === undefined ? "" : JSON.stringify(body));
  }
  function readBody(req) { return new Promise((r) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => r(d)); }); }

  function table(name) { return { member_licenses: state.licenses, member_packs: state.packs, member_overrides: state.overrides, member_attempts: state.attempts, member_settings: state.settings, member_email_status: state.emailStatus, member_founding: state.founding, member_mail_log: state.mailLog, member_activation_tokens: state.activation, early_access_videos: state.earlyAccess, member_pack_guides: state.guides }[name]; }

  function match(row, params) {
    for (const [k, v] of params) {
      if (["select", "on_conflict", "order"].includes(k)) continue;
      const [op, ...rest] = v.split(".");
      const val = rest.join(".");
      const rv = row[k];
      if (op === "eq" && String(rv) !== val) return false;
      if (op === "gt" && !(String(rv) > val)) return false;
      if (op === "is" && !(val === "false" ? rv === false : val === "true" ? rv === true : rv == null)) return false;
      if (op === "gte" && !(String(rv) >= val)) return false;
      if (op === "in") { const list = val.replace(/^\(|\)$/g, "").split(","); if (!list.includes(String(rv))) return false; }
    }
    return true;
  }
  function project(rows, params) {
    const sel = params.get("select");
    if (!sel || sel === "*") return rows;
    const cols = sel.split(",");
    return rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
  }

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const raw = await readBody(req);
    const path = u.pathname;
    if (req.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }

    // ---- Gumroad ----
    if (path === "/v2/licenses/verify") {
      if (state.gumroadDown) return send(res, 503, { success: false });
      const f = new URLSearchParams(raw);
      const key = f.get("license_key");
      if (state.gumroadDownKeys.includes(key)) return send(res, 503, { success: false });
      const prod = f.get("product_id") || f.get("product_permalink");
      const g = state.gumroad[key];
      if (!g || g.product !== prod) return send(res, 404, { success: false, message: "That license does not exist for the provided product." });
      return send(res, g.status, g.body);
    }

    if (path === "/v2/sales") {
      state.salesCalls.push(u.search);
      if (state.salesDown) return send(res, 503, { success: false });
      if ((req.headers.authorization || "") !== "Bearer gumtoken") return send(res, 401, { success: false, message: "Not authorized." });
      const email = u.searchParams.get("email");
      const rows = state.sales.filter((x) => !email || String(x.email).toLowerCase() === email.toLowerCase() || String(x.purchase_email || "").toLowerCase() === email.toLowerCase());
      return send(res, 200, { success: true, sales: rows });
    }
    const subm = path.match(/^\/v2\/products\/([^/]+)\/subscribers$/);
    if (subm) {
      if (state.salesDown) return send(res, 503, { success: false });
      if ((req.headers.authorization || "") !== "Bearer gumtoken") return send(res, 401, { success: false });
      const email = (u.searchParams.get("email") || "").toLowerCase();
      const rows = (state.subscribers[subm[1]] || []).filter((x) => !email || String(x.email).toLowerCase() === email);
      return send(res, 200, { success: true, subscribers: rows });
    }
    if (path === "/emails" && req.method === "POST") {
      if (state.resendFail) return send(res, 500, { message: "mock failure" });
      state.sentEmails.push({ auth: req.headers.authorization, ...JSON.parse(raw) });
      return send(res, 200, { id: "mock-email-" + state.sentEmails.length });
    }

    // ---- Apps Script web app (Gmail sender) mock: POST -> 302 -> GET result, like Google ----
    if (path === "/macros/s/mock/exec" && req.method === "POST") {
      let b = {}; try { b = JSON.parse(raw); } catch {}
      state.appsScript.push(b);
      let out;
      if (state.appsScriptFail) out = { ok: false, error: "mock_failure" };
      else if (b.secret !== "apps-script-mock-secret-0123456789abcdef") out = { ok: false, error: "unauthorized" };
      else {
        state.sentEmails.push({ via: "apps_script", to: [b.to], text: "验证码：" + b.code + "\n或打开登录链接：" + b.link, subject: "令狐复利社会员登录验证码：" + b.code });
        out = { ok: true };
      }
      const id = "res" + state.appsScript.length + "-" + Math.random().toString(36).slice(2);
      state.appsResults = state.appsResults || {}; state.appsResults[id] = out;
      res.writeHead(302, { Location: "/macros/echo?id=" + id }); return res.end();
    }
    if (path === "/macros/echo") {
      const out = (state.appsResults || {})[u.searchParams.get("id")] || { ok: false };
      return send(res, 200, out);
    }

    // ---- GoTrue ----
    if (path === "/auth/v1/signup" && req.method === "POST") {
      const b = JSON.parse(raw);
      const email = String(b.email || "").toLowerCase();
      if (state.users.some((x) => x.email === email)) return send(res, 422, { code: 422, msg: "User already registered", error_code: "user_already_exists" });
      if (String(b.password || "").length < 6) return send(res, 422, { msg: "Password should be at least 6 characters." });
      const user = { id: uuid(), email, password: b.password, confirmed: !state.confirmEmail };
      state.users.push(user);
      if (state.confirmEmail) return send(res, 200, { id: user.id, email, aud: "authenticated", role: "authenticated" });
      const tok = mkTok(user.id); state.tokens[tok] = user.id;
      return send(res, 200, { access_token: tok, token_type: "bearer", expires_in: 3600, refresh_token: "r-" + user.id, user: { id: user.id, email, aud: "authenticated", role: "authenticated", identities: [{ id: user.id }] } });
    }
    if (path === "/auth/v1/token" && req.method === "POST") {
      const b = JSON.parse(raw);
      if (u.searchParams.get("grant_type") === "refresh_token") {
        const uid = String(b.refresh_token || "").replace(/^r-/, "");
        const user = state.users.find((x) => x.id === uid);
        if (!user) return send(res, 400, { msg: "invalid refresh token" });
        const tok = mkTok(user.id); state.tokens[tok] = user.id;
        return send(res, 200, { access_token: tok, token_type: "bearer", expires_in: 3600, refresh_token: b.refresh_token, user: { id: user.id, email: user.email, aud: "authenticated" } });
      }
      const user = state.users.find((x) => x.email === String(b.email || "").toLowerCase() && x.password === b.password);
      if (!user) return send(res, 400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
      if (user.confirmed === false) return send(res, 400, { code: 400, error_code: "email_not_confirmed", msg: "Email not confirmed" });
      const tok = mkTok(user.id); state.tokens[tok] = user.id;
      return send(res, 200, { access_token: tok, token_type: "bearer", expires_in: 3600, refresh_token: "r-" + user.id, user: { id: user.id, email: user.email, aud: "authenticated", role: "authenticated" } });
    }
    if (path === "/auth/v1/user") {
      const tok = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const uid = state.tokens[tok];
      const user = state.users.find((x) => x.id === uid);
      if (!user) return send(res, 401, { msg: "invalid JWT" });
      return send(res, 200, { id: user.id, email: user.email, aud: "authenticated", role: "authenticated" });
    }
    if (path === "/auth/v1/logout") {
      const tok = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      delete state.tokens[tok];
      res.writeHead(204, CORS); return res.end();
    }
    if (path === "/auth/v1/admin/users" && req.method === "GET") {
      if (req.headers.apikey !== "service") return send(res, 401, {});
      const per = Number(u.searchParams.get("per_page") || 50), page = Number(u.searchParams.get("page") || 1);
      return send(res, 200, { users: state.users.slice((page - 1) * per, page * per).map((x) => ({ id: x.id, email: x.email, email_confirmed_at: x.confirmed === false ? null : "2026-12-25T00:00:00Z" })) });
    }
    const adm = path.match(/^\/auth\/v1\/admin\/users\/(.+)$/);
    if (adm && req.method === "PUT") {
      if (req.headers.apikey !== "service") return send(res, 401, {});
      const user = state.users.find((x) => x.id === adm[1]);
      if (!user) return send(res, 404, {});
      const b = JSON.parse(raw); if (b.password) user.password = b.password; if (b.email_confirm) user.confirmed = true;
      return send(res, 200, { id: user.id, email: user.email });
    }
    if (path === "/auth/v1/admin/users" && req.method === "POST") {
      if (req.headers.apikey !== "service") return send(res, 401, {});
      const b = JSON.parse(raw);
      const email = String(b.email || "").toLowerCase();
      if (state.users.some((x) => x.email === email)) return send(res, 422, { msg: "already registered" });
      const user = { id: uuid(), email, password: null, confirmed: !!b.email_confirm };
      state.users.push(user);
      return send(res, 200, { id: user.id, email });
    }
    if (path === "/auth/v1/admin/generate_link" && req.method === "POST") {
      if (req.headers.apikey !== "service") return send(res, 401, {});
      const b = JSON.parse(raw);
      const email = String(b.email || "").toLowerCase();
      if (!state.users.some((x) => x.email === email)) return send(res, 404, { msg: "User not found" });
      const n = state.linkSeq++;
      const hashed = "hash-" + n + "-" + Math.random().toString(36).slice(2);
      const otp = String(100000 + ((n * 7919) % 900000));
      // a new link invalidates the previous one for this email (like Supabase: one active token per user)
      for (const k of Object.keys(state.links)) if (state.links[k].email === email) state.links[k].used = true;
      state.links[hashed] = { email, otp, used: false };
      state.otps[email + "|" + otp] = hashed;
      return send(res, 200, { id: "u", email, properties: { action_link: "http://mock/verify?token=" + hashed, hashed_token: hashed, email_otp: otp, verification_type: "magiclink", redirect_to: "" } });
    }
    if (path === "/auth/v1/verify" && req.method === "POST") {
      const b = JSON.parse(raw);
      let hashed = b.token_hash || (b.token && b.email ? state.otps[String(b.email).toLowerCase() + "|" + String(b.token)] : null);
      const l = hashed ? state.links[hashed] : null;
      if (!l || l.used || (b.email && String(b.email).toLowerCase() !== l.email)) return send(res, 403, { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" });
      l.used = true;
      const user = state.users.find((x) => x.email === l.email);
      const tok = mkTok(user.id); state.tokens[tok] = user.id;
      return send(res, 200, { access_token: tok, token_type: "bearer", expires_in: 3600, refresh_token: "r-" + user.id, user: { id: user.id, email: user.email, aud: "authenticated", role: "authenticated" } });
    }
    if (path === "/auth/v1/settings") return send(res, 200, { external: { email: true } });

    // ---- PostgREST RPC ----
    if (path === "/rest/v1/rpc/member_consume_activation" && req.method === "POST") {
      if (req.headers.apikey !== "service") return send(res, 401, {});
      const h = JSON.parse(raw).p_hash;
      const t = state.activation.find((x) => x.token_hash === h && !x.used_at && !x.revoked_at && Date.parse(x.expires_at) > Date.now());
      if (!t) return send(res, 200, []);
      t.used_at = new Date().toISOString();
      return send(res, 200, [{ email: t.email, purpose: t.purpose }]);
    }
    if (path === "/rest/v1/rpc/member_password_state" && req.method === "POST") {
      if (req.headers.apikey !== "service") return send(res, 401, {});
      const e = String(JSON.parse(raw).p_email || "").toLowerCase();
      const u = state.users.find((x) => x.email === e);
      return send(res, 200, u ? [{ user_id: u.id, has_password: !!u.password }] : []);
    }
    const del = path.match(/^\/auth\/v1\/admin\/users\/(.+)$/);
    if (del && req.method === "DELETE") {
      if (req.headers.apikey !== "service") return send(res, 401, {});
      state.users = state.users.filter((x) => x.id !== del[1]);
      return send(res, 200, {});
    }

    // ---- PostgREST ----
    if (path.startsWith("/rest/v1/")) {
      if (req.headers.apikey !== "service") return send(res, 401, { message: "permission denied (mock: anon has no access)" });
      const name = path.slice("/rest/v1/".length);
      const t = table(name);
      if (!t) return send(res, 404, {});
      const params = [...u.searchParams.entries()].map(([k, v]) => [k, decodeURIComponent(v)]);
      const pm = new Map(params);
      if (req.method === "GET") return send(res, 200, project(t.filter((r) => match(r, params)), pm));
      if (req.method === "POST") {
        const rows = [].concat(JSON.parse(raw));
        for (const r of rows) {
          const conflict = pm.get("on_conflict");
          const ex = conflict ? t.find((x) => x[conflict] === r[conflict]) : null;
          if (ex) Object.assign(ex, r, { updated_at: new Date().toISOString() });
          else t.push({ id: name === "member_attempts" ? state.seq++ : uuid(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ok: false, published: true, ...r });
        }
        res.writeHead(201, CORS); return res.end();
      }
      if (req.method === "PATCH") {
        const b = JSON.parse(raw);
        t.filter((r) => match(r, params)).forEach((r) => Object.assign(r, b));
        res.writeHead(204, CORS); return res.end();
      }
      if (req.method === "DELETE") {
        const keep = t.filter((r) => !match(r, params));
        t.length = 0; t.push(...keep);
        res.writeHead(204, CORS); return res.end();
      }
    }
    send(res, 404, { path });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, state, port: server.address().port, uuid })));
}
