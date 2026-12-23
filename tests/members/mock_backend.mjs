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
    settings: [
      { key: "gumroad_product_id_membership", value: "" },
      { key: "gumroad_product_id_lifetime", value: "" },
    ],
    seq: 1,
  };
  const uuid = () => "00000000-0000-4000-8000-" + String(state.seq++).padStart(12, "0");

  const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS" };
  function send(res, status, body, headers = {}) {
    res.writeHead(status, { "Content-Type": "application/json", ...CORS, ...headers });
    res.end(body === undefined ? "" : JSON.stringify(body));
  }
  function readBody(req) { return new Promise((r) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => r(d)); }); }

  function table(name) { return { member_licenses: state.licenses, member_packs: state.packs, member_overrides: state.overrides, member_attempts: state.attempts, member_settings: state.settings }[name]; }

  function match(row, params) {
    for (const [k, v] of params) {
      if (["select", "on_conflict", "order"].includes(k)) continue;
      const [op, ...rest] = v.split(".");
      const val = rest.join(".");
      const rv = row[k];
      if (op === "eq" && String(rv) !== val) return false;
      if (op === "is" && !(val === "false" ? rv === false : val === "true" ? rv === true : rv == null)) return false;
      if (op === "gte" && !(String(rv) >= val)) return false;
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
      const prod = f.get("product_id") || f.get("product_permalink");
      const g = state.gumroad[key];
      if (!g || g.product !== prod) return send(res, 404, { success: false, message: "That license does not exist for the provided product." });
      return send(res, g.status, g.body);
    }

    // ---- GoTrue ----
    if (path === "/auth/v1/signup" && req.method === "POST") {
      const b = JSON.parse(raw);
      const email = String(b.email || "").toLowerCase();
      if (state.users.some((x) => x.email === email)) return send(res, 422, { code: 422, msg: "User already registered", error_code: "user_already_exists" });
      if (String(b.password || "").length < 6) return send(res, 422, { msg: "Password should be at least 6 characters." });
      const user = { id: uuid(), email, password: b.password };
      state.users.push(user);
      const tok = "tok-" + user.id; state.tokens[tok] = user.id;
      return send(res, 200, { access_token: tok, token_type: "bearer", expires_in: 3600, refresh_token: "r-" + user.id, user: { id: user.id, email, aud: "authenticated", role: "authenticated", identities: [{ id: user.id }] } });
    }
    if (path === "/auth/v1/token" && req.method === "POST") {
      const b = JSON.parse(raw);
      if (u.searchParams.get("grant_type") === "refresh_token") {
        const uid = String(b.refresh_token || "").replace(/^r-/, "");
        const user = state.users.find((x) => x.id === uid);
        if (!user) return send(res, 400, { msg: "invalid refresh token" });
        const tok = "tok-" + user.id; state.tokens[tok] = user.id;
        return send(res, 200, { access_token: tok, token_type: "bearer", expires_in: 3600, refresh_token: b.refresh_token, user: { id: user.id, email: user.email, aud: "authenticated" } });
      }
      const user = state.users.find((x) => x.email === String(b.email || "").toLowerCase() && x.password === b.password);
      if (!user) return send(res, 400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
      const tok = "tok-" + user.id; state.tokens[tok] = user.id;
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
      return send(res, 200, { users: state.users.slice((page - 1) * per, page * per).map((x) => ({ id: x.id, email: x.email })) });
    }
    const adm = path.match(/^\/auth\/v1\/admin\/users\/(.+)$/);
    if (adm && req.method === "PUT") {
      if (req.headers.apikey !== "service") return send(res, 401, {});
      const user = state.users.find((x) => x.id === adm[1]);
      if (!user) return send(res, 404, {});
      const b = JSON.parse(raw); if (b.password) user.password = b.password;
      return send(res, 200, { id: user.id, email: user.email });
    }
    if (path === "/auth/v1/settings") return send(res, 200, { external: { email: true } });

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
