/* =========================================================
   Kairos Studios — dashboard backend (Cloudflare Worker)

   One Worker on dashboard.kairosstudioss.com:
   - POST /api/submit   public: the website's contact form posts here
   - /api/*             team only: login, requests, screenshots, game stats
   - everything else    the dashboard app itself (HTML/CSS/JS from assets.js)

   Bindings: DB (D1), SHOTS (KV, screenshot files),
   secrets: SESSION_SECRET, DISCORD_WEBHOOK / TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_IDS (optional).
   ========================================================= */
import { INDEX_HTML, APP_JS, APP_CSS } from "./assets.js";

const ALLOWED_ORIGINS = ["https://kairosstudioss.com", "https://www.kairosstudioss.com"];
const STATUSES = ["new", "reviewing", "contacted", "deal", "rejected"];
const GOALS = ["Improve monetization", "Sell a stake", "Sell my game", "Other"];
const ROLES = ["Owner", "Co-owner", "Developer", "Other"];
const SESSION_DAYS = 14;
const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SUBMITS_PER_HOUR = 5;
const LOGIN_TRIES = 10; // per IP per 15 minutes
const PBKDF2_ITERATIONS = 100000;

const enc = new TextEncoder();

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Strict-Transport-Security": "max-age=31536000",
};
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://tr.rbxcdn.com https://kairosstudioss.com",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/submit") return await handleSubmit(request, env, ctx);
      if (url.pathname.startsWith("/api/")) return await handleApi(request, env, url);
      return serveAsset(url.pathname);
    } catch (err) {
      console.error(err && err.stack ? err.stack : err);
      return json({ error: "server_error" }, 500);
    }
  },
};

/* ---------- responses ---------- */
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SECURITY_HEADERS, ...extra },
  });
}

function serveAsset(path) {
  const files = {
    "/": [INDEX_HTML, "text/html; charset=utf-8"],
    "/index.html": [INDEX_HTML, "text/html; charset=utf-8"],
    "/app.js": [APP_JS, "text/javascript; charset=utf-8"],
    "/app.css": [APP_CSS, "text/css; charset=utf-8"],
  };
  const hit = files[path];
  if (!hit) return new Response("Not found", { status: 404, headers: SECURITY_HEADERS });
  return new Response(hit[0], {
    headers: { "Content-Type": hit[1], "Cache-Control": "no-cache", "Content-Security-Policy": CSP, ...SECURITY_HEADERS },
  });
}

/* ---------- small crypto helpers ---------- */
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex) => new Uint8Array(hex.match(/.{2}/g).map((h) => parseInt(h, 16)));
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function sha256hex(text) {
  return toHex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromHex(saltHex), iterations: PBKDF2_ITERATIONS }, key, 256);
  return toHex(bits);
}
const clientIp = (request) => request.headers.get("CF-Connecting-IP") || "unknown";
const ipHash = (request, env) => sha256hex(clientIp(request) + "|" + env.SESSION_SECRET);

/* ---------- sessions ----------
   cookie = "<userId>.<expiresMs>.<hmac>", signed with SESSION_SECRET + the user's
   password salt, so changing a password logs out every old session. */
async function makeSessionCookie(env, user) {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const payload = `${user.id}.${exp}`;
  const token = `${payload}.${await hmac(env.SESSION_SECRET + user.pass_salt, payload)}`;
  return `kd_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`;
}
const clearCookie = "kd_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0";

async function readSession(request, env) {
  const m = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)kd_session=([^;]+)/);
  if (!m) return null;
  const [uid, exp, sig] = m[1].split(".");
  if (!uid || !exp || !sig || Number(exp) < Date.now()) return null;
  const user = await env.DB.prepare("SELECT id, username, display_name, pass_salt FROM users WHERE id = ?").bind(Number(uid)).first();
  if (!user) return null;
  const good = await hmac(env.SESSION_SECRET + user.pass_salt, `${uid}.${exp}`);
  return safeEqual(good, sig) ? user : null;
}

/* ---------- public: contact form ---------- */
function corsHeaders(origin) {
  return ALLOWED_ORIGINS.includes(origin)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Accept, Content-Type", "Access-Control-Max-Age": "86400", Vary: "Origin" }
    : { Vary: "Origin" };
}

async function handleSubmit(request, env, ctx) {
  const origin = request.headers.get("Origin") || "";
  const cors = corsHeaders(origin);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, cors);
  if (!ALLOWED_ORIGINS.includes(origin)) return json({ error: "origin_not_allowed" }, 403, cors);

  let form;
  try {
    form = await request.formData();
  } catch (_) {
    return json({ error: "bad_form" }, 400, cors);
  }
  const field = (k, max) => String(form.get(k) || "").trim().slice(0, max);

  // spam trap: bots fill every field, real visitors never see this one
  if (field("website", 200)) return json({ ok: true }, 200, cors);

  const gameLink = field("game_link", 300);
  const discord = field("discord", 64);
  const email = field("email", 254);
  const role = field("role", 32);
  const goals = [...new Set(form.getAll("goal").map(String))].filter((g) => GOALS.includes(g));
  const goalOther = field("goal_other", 200);
  const message = field("message", 4000);

  const placeMatch = gameLink.match(/^https?:\/\/(?:www\.|web\.)?roblox\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?games\/(\d+)/i);
  const isShare = /^https?:\/\/(?:www\.)?roblox\.com\/share\?code=/i.test(gameLink);
  const bad = (name) => json({ error: "invalid", field: name }, 400, cors);
  if (!placeMatch && !isShare) return bad("game_link");
  if (!discord) return bad("discord");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return bad("email");
  if (!ROLES.includes(role)) return bad("role");
  if (!goals.length) return bad("goal");
  if (goals.includes("Other") && !goalOther) return bad("goal_other");

  const files = form.getAll("screenshots").filter((f) => f && typeof f === "object" && f.size > 0);
  if (files.length > MAX_FILES) return bad("screenshots");
  for (const f of files) {
    if (!/^image\/(png|jpe?g|webp|gif)$/i.test(f.type) || f.size > MAX_FILE_BYTES) return bad("screenshots");
  }

  const ip = await ipHash(request, env);
  const since = new Date(Date.now() - 3600e3).toISOString();
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM requests WHERE ip_hash = ? AND created_at > ?").bind(ip, since).first();
  if (recent && recent.n >= SUBMITS_PER_HOUR) return json({ error: "rate_limited" }, 429, cors);

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const shots = [];
  for (let i = 0; i < files.length; i++) {
    const key = `${id}/${i}`;
    const name = String(files[i].name || `screenshot-${i + 1}`).slice(0, 100);
    await env.SHOTS.put(key, await files[i].arrayBuffer(), { metadata: { type: files[i].type, name } });
    shots.push({ key, type: files[i].type, name });
  }

  const game = placeMatch ? await resolveGame(placeMatch[1]).catch(() => ({})) : {};

  await env.DB.prepare(
    `INSERT INTO requests (id, created_at, game_link, place_id, universe_id, game_name, game_icon, discord, email, role, goals, goal_other, message, shots, ip_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, createdAt, gameLink, placeMatch ? placeMatch[1] : null, game.universeId || null, game.name || null, game.icon || null,
      discord, email || null, role, JSON.stringify(goals), goalOther || null, message || null, JSON.stringify(shots), ip)
    .run();

  const note = { id, gameLink, game, discord, email, role, goals, goalOther, message, shots: shots.length };
  if (env.DISCORD_WEBHOOK) ctx.waitUntil(notifyDiscord(env, note).catch(() => {}));
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_IDS) ctx.waitUntil(notifyTelegram(env, note).catch((e) => console.error("telegram", e)));
  return json({ ok: true }, 200, cors);
}

/* ---------- Roblox lookups ---------- */
async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000), cf: { cacheTtl: 60 } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function resolveGame(placeId) {
  const u = await fetchJson(`https://apis.roblox.com/universes/v1/places/${placeId}/universe`);
  if (!u || !u.universeId) return {};
  const universeId = String(u.universeId);
  const [g, t] = await Promise.all([
    fetchJson(`https://games.roblox.com/v1/games?universeIds=${universeId}`).catch(() => null),
    fetchJson(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${universeId}&size=150x150&format=Png&isCircular=false`).catch(() => null),
  ]);
  return {
    universeId,
    name: (g && g.data && g.data[0] && g.data[0].name) || null,
    icon: (t && t.data && t.data[0] && t.data[0].imageUrl) || null,
  };
}

// live stats + fresh icons for several games at once (icons on Roblox's CDN expire)
async function gameStats(ids) {
  const list = ids.join(",");
  const [g, v, t] = await Promise.all([
    fetchJson(`https://games.roblox.com/v1/games?universeIds=${list}`).catch(() => null),
    fetchJson(`https://games.roblox.com/v1/games/votes?universeIds=${list}`).catch(() => null),
    fetchJson(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${list}&size=150x150&format=Png&isCircular=false`).catch(() => null),
  ]);
  const out = {};
  for (const id of ids) out[id] = {};
  for (const x of (g && g.data) || []) Object.assign(out[x.id] || (out[x.id] = {}), { name: x.name, playing: x.playing, visits: x.visits, favorites: x.favoritedCount, created: x.created, updated: x.updated });
  for (const x of (v && v.data) || []) {
    const total = x.upVotes + x.downVotes;
    Object.assign(out[x.id] || (out[x.id] = {}), { likes: x.upVotes, dislikes: x.downVotes, likeRatio: total ? Math.round((x.upVotes / total) * 100) : null });
  }
  for (const x of (t && t.data) || []) Object.assign(out[x.targetId] || (out[x.targetId] = {}), { icon: x.imageUrl });
  return out;
}

async function notifyDiscord(env, r) {
  const goals = r.goals.map((g) => (g === "Other" && r.goalOther ? `Other: ${r.goalOther}` : g)).join(", ");
  const fields = [
    { name: "Discord", value: r.discord, inline: true },
    { name: "Role", value: r.role, inline: true },
    { name: "Looking for", value: goals || "–", inline: false },
  ];
  if (r.email) fields.splice(2, 0, { name: "Email", value: r.email, inline: true });
  if (r.message) fields.push({ name: "Message", value: r.message.slice(0, 1000), inline: false });
  if (r.shots) fields.push({ name: "Screenshots", value: String(r.shots), inline: true });
  await fetch(env.DISCORD_WEBHOOK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "Kairos Dashboard",
      allowed_mentions: { parse: [] },
      embeds: [{
        title: `New request: ${r.game.name || "Roblox game"}`.slice(0, 250),
        url: r.gameLink,
        color: 0xffc61a,
        thumbnail: r.game.icon ? { url: r.game.icon } : undefined,
        fields,
        footer: { text: "Open the dashboard: dashboard.kairosstudioss.com" },
        timestamp: new Date().toISOString(),
      }],
    }),
  });
}

// Telegram: game icon as photo, details as caption, buttons to the dashboard and the game
async function notifyTelegram(env, r) {
  const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const goals = r.goals.map((g) => (g === "Other" && r.goalOther ? `Other (${r.goalOther})` : g)).join(", ");
  const lines = [
    `🟡 <b>Neue Anfrage: ${esc(r.game.name || "Roblox-Spiel")}</b>`,
    "",
    `<b>Discord:</b> <code>${esc(r.discord)}</code> · ${esc(r.role)}`,
    ...(r.email ? [`<b>E-Mail:</b> ${esc(r.email)}`] : []),
    `<b>Will:</b> ${esc(goals)}`,
  ];
  if (r.message) lines.push("", `<i>„${esc(r.message.length > 400 ? r.message.slice(0, 400) + "…" : r.message)}“</i>`);
  if (r.shots) lines.push("", `📎 ${r.shots} Screenshot${r.shots > 1 ? "s" : ""}`);
  const text = lines.join("\n");
  const reply_markup = {
    inline_keyboard: [[
      { text: "Im Dashboard öffnen", url: `https://dashboard.kairosstudioss.com/#r=${r.id}` },
      { text: "Spiel öffnen", url: r.gameLink },
    ]],
  };
  let photo = null;
  if (r.game.universeId) {
    const t = await fetchJson(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${r.game.universeId}&size=512x512&format=Png&isCircular=false`).catch(() => null);
    photo = (t && t.data && t.data[0] && t.data[0].imageUrl) || null;
  }
  const base = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}`;
  const send = (method, body) => fetch(`${base}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  for (const chat_id of env.TELEGRAM_CHAT_IDS.split(",").map((x) => x.trim()).filter(Boolean)) {
    const asText = { chat_id, text, parse_mode: "HTML", reply_markup, link_preview_options: { is_disabled: true } };
    if (photo && text.length <= 1000) {
      const res = await send("sendPhoto", { chat_id, photo, caption: text, parse_mode: "HTML", reply_markup });
      if (res.ok) continue;
    }
    await send("sendMessage", asText);
  }
}

/* ---------- team API ---------- */
async function readJson(request) {
  try {
    return await request.json();
  } catch (_) {
    return {};
  }
}

async function handleApi(request, env, url) {
  const { method } = request;
  const path = url.pathname;

  // state-changing calls must come from the dashboard itself
  if (method !== "GET" && method !== "HEAD") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return json({ error: "forbidden" }, 403);
  }

  if (path === "/api/login" && method === "POST") return login(request, env);
  if (path === "/api/logout" && method === "POST") return json({ ok: true }, 200, { "Set-Cookie": clearCookie });

  const user = await readSession(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  if (path === "/api/me" && method === "GET") return json({ user: { username: user.username, name: user.display_name } });

  if (path === "/api/password" && method === "POST") return changePassword(request, env, user);

  if (path === "/api/requests" && method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT id, created_at, game_link, place_id, universe_id, game_name, game_icon, discord, email, role, goals, goal_other,
              status, updated_at, updated_by, json_array_length(shots) AS shot_count, substr(coalesce(message, ''), 1, 160) AS preview
       FROM requests ORDER BY created_at DESC LIMIT 1000`
    ).all();
    return json({ requests: results.map((r) => ({ ...r, goals: JSON.parse(r.goals || "[]") })) });
  }

  const one = path.match(/^\/api\/requests\/([0-9a-f-]{36})$/);
  if (one) {
    const id = one[1];
    if (method === "GET") {
      const r = await env.DB.prepare("SELECT * FROM requests WHERE id = ?").bind(id).first();
      if (!r) return json({ error: "not_found" }, 404);
      delete r.ip_hash;
      return json({ request: { ...r, goals: JSON.parse(r.goals || "[]"), shots: JSON.parse(r.shots || "[]") } });
    }
    if (method === "PATCH") {
      const body = await readJson(request);
      const sets = [];
      const args = [];
      if (body.status !== undefined) {
        if (!STATUSES.includes(body.status)) return json({ error: "invalid_status" }, 400);
        sets.push("status = ?");
        args.push(body.status);
      }
      if (body.notes !== undefined) {
        sets.push("notes = ?");
        args.push(String(body.notes).slice(0, 10000));
      }
      if (!sets.length) return json({ error: "nothing_to_update" }, 400);
      sets.push("updated_at = ?", "updated_by = ?");
      args.push(new Date().toISOString(), user.display_name);
      const res = await env.DB.prepare(`UPDATE requests SET ${sets.join(", ")} WHERE id = ?`).bind(...args, id).run();
      if (!res.meta.changes) return json({ error: "not_found" }, 404);
      const r = await env.DB.prepare("SELECT status, notes, updated_at, updated_by FROM requests WHERE id = ?").bind(id).first();
      return json({ ok: true, request: r });
    }
    if (method === "DELETE") {
      const r = await env.DB.prepare("SELECT shots FROM requests WHERE id = ?").bind(id).first();
      if (!r) return json({ error: "not_found" }, 404);
      for (const s of JSON.parse(r.shots || "[]")) await env.SHOTS.delete(s.key);
      await env.DB.prepare("DELETE FROM requests WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
  }

  const shot = path.match(/^\/api\/shots\/([0-9a-f-]{36}\/\d)$/);
  if (shot && method === "GET") {
    const { value, metadata } = await env.SHOTS.getWithMetadata(shot[1], "arrayBuffer");
    if (!value) return new Response("Not found", { status: 404, headers: SECURITY_HEADERS });
    const type = metadata && /^image\/(png|jpe?g|webp|gif)$/i.test(metadata.type) ? metadata.type : "application/octet-stream";
    return new Response(value, { headers: { "Content-Type": type, "Cache-Control": "private, max-age=86400", ...SECURITY_HEADERS } });
  }

  if (path === "/api/games" && method === "GET") {
    const ids = [...new Set((url.searchParams.get("ids") || "").split(",").filter((x) => /^\d{1,20}$/.test(x)))].slice(0, 50);
    if (!ids.length) return json({ games: {} });
    return json({ games: await gameStats(ids) });
  }

  return json({ error: "not_found" }, 404);
}

async function login(request, env) {
  const ip = await ipHash(request, env);
  const windowStart = Date.now() - 15 * 60e3;
  const tries = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE ip_hash = ? AND at > ?").bind(ip, windowStart).first();
  if (tries && tries.n >= LOGIN_TRIES) return json({ error: "too_many_attempts" }, 429);

  const body = await readJson(request);
  const username = String(body.username || "").trim().toLowerCase().slice(0, 64);
  const password = String(body.password || "").slice(0, 200);
  const user = username ? await env.DB.prepare("SELECT * FROM users WHERE username = ?").bind(username).first() : null;
  const ok = user && safeEqual(await hashPassword(password, user.pass_salt), user.pass_hash);
  if (!ok) {
    await env.DB.prepare("INSERT INTO login_attempts (ip_hash, at) VALUES (?, ?)").bind(ip, Date.now()).run();
    await env.DB.prepare("DELETE FROM login_attempts WHERE at < ?").bind(Date.now() - 86400e3).run();
    return json({ error: "invalid_login" }, 401);
  }
  await env.DB.prepare("DELETE FROM login_attempts WHERE ip_hash = ?").bind(ip).run();
  return json({ ok: true, user: { username: user.username, name: user.display_name } }, 200, { "Set-Cookie": await makeSessionCookie(env, user) });
}

async function changePassword(request, env, sessionUser) {
  const body = await readJson(request);
  const current = String(body.current || "");
  const next = String(body.next || "");
  if (next.length < 10 || next.length > 200) return json({ error: "weak_password" }, 400);
  const user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(sessionUser.id).first();
  if (!safeEqual(await hashPassword(current, user.pass_salt), user.pass_hash)) return json({ error: "wrong_password" }, 403);
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await hashPassword(next, salt);
  await env.DB.prepare("UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?").bind(hash, salt, user.id).run();
  return json({ ok: true }, 200, { "Set-Cookie": await makeSessionCookie(env, { ...user, pass_salt: salt }) });
}
