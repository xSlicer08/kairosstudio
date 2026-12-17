/* =========================================================
   Kairos Dashboard — client
   Everything user-submitted is rendered with textContent, never innerHTML.
   ========================================================= */
(() => {
  "use strict";

  const STATUSES = [
    { id: "new", label: "New" },
    { id: "reviewing", label: "Reviewing" },
    { id: "contacted", label: "Contacted" },
    { id: "deal", label: "Deal" },
    { id: "rejected", label: "Rejected" },
  ];
  const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.id, s.label]));
  const GOAL_SHORT = { "Improve monetization": "Monetization", "Sell a stake": "Sell a stake", "Sell my game": "Sell game", Other: "Other" };
  const LOGO = "https://kairosstudioss.com/assets/brand/kairos-logo.png";
  const REFRESH_MS = 60_000;

  const ICONS = {
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
    ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7M9 7h8v8"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
    game: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="11" rx="3"/><path d="M8 11v3M6.5 12.5h3M15 12h.01M17.5 13.5h.01"/></svg>',
    inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13l2.5-7h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 13h5l1 2h4l1-2h5"/></svg>',
    key: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3M16 17l5-5-5-5M21 12H9"/></svg>',
  };

  const state = { user: null, requests: [], games: {}, filter: "all", query: "", selected: null, detail: null, lastLoad: null, seen: null };
  const app = document.getElementById("app");

  /* ---------- helpers ---------- */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "dataset") Object.assign(el.dataset, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const icon = (name, cls) => {
    const s = h("span", { class: cls || "ico", "aria-hidden": "true" });
    s.innerHTML = ICONS[name]; // trusted constants only
    return s.firstChild;
  };
  const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString("en-US"));
  const compact = (n) => {
    if (n == null) return "–";
    if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
    return String(n);
  };
  const ago = (iso) => {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
    return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  };
  const fullDate = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const safeRoblox = (url) => (/^https:\/\/(www\.|web\.)?roblox\.com\//i.test(url || "") ? url : null);
  const safeIcon = (url) => (/^https:\/\/tr\.rbxcdn\.com\//i.test(url || "") ? url : null);

  function toast(msg, kind = "ok") {
    const t = h("div", { class: `toast is-${kind}`, text: msg });
    document.getElementById("toasts").append(t);
    setTimeout(() => t.remove(), 2600);
  }

  async function api(path, opts = {}) {
    const init = { method: opts.method || "GET", credentials: "same-origin", headers: {} };
    if (opts.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, init);
    let data = {};
    try {
      data = await res.json();
    } catch (_) {
      /* empty body */
    }
    if (res.status === 401 && path !== "/api/login" && path !== "/api/password") {
      state.user = null;
      closeDrawer(true);
      renderLogin();
      throw Object.assign(new Error("unauthorized"), { status: 401 });
    }
    if (!res.ok) throw Object.assign(new Error(data.error || String(res.status)), { status: res.status, data });
    return data;
  }

  function gameIcon(r, size) {
    const g = state.games[r.universe_id] || {};
    const src = safeIcon(g.icon) || safeIcon(r.game_icon);
    if (src) return h("img", { class: "game-icon", src, alt: "", loading: "lazy", width: size, height: size });
    const fb = h("span", { class: "game-icon game-icon-fallback" });
    fb.append(icon("game"));
    return fb;
  }
  const gameName = (r) => (state.games[r.universe_id] && state.games[r.universe_id].name) || r.game_name || "Unknown game";
  const statusPill = (s) => h("span", { class: `pill s-${s}` }, h("span", { class: "dot" }), STATUS_LABEL[s] || s);
  const goalChips = (goals, other) =>
    h("div", { class: "chips" }, (goals || []).map((g) => h("span", { class: g === "Other" ? "chip chip-muted" : g === "Improve monetization" ? "chip" : "chip chip-sky", title: g === "Other" && other ? other : g, text: GOAL_SHORT[g] || g })));

  /* ---------- login ---------- */
  function renderLogin() {
    document.title = "Kairos Dashboard";
    const err = h("p", { class: "form-error", hidden: true, role: "alert" });
    const user = h("input", { class: "input", id: "l-user", name: "username", autocomplete: "username", required: true, autocapitalize: "none", spellcheck: "false" });
    const pass = h("input", { class: "input", id: "l-pass", name: "password", type: "password", autocomplete: "current-password", required: true });
    const btn = h("button", { class: "btn btn-gold btn-block", type: "submit", text: "Log in" });
    const form = h(
      "form",
      {
        class: "login-card",
        onsubmit: async (e) => {
          e.preventDefault();
          err.hidden = true;
          btn.disabled = true;
          btn.textContent = "Logging in…";
          try {
            const { user: u } = await api("/api/login", { method: "POST", body: { username: user.value, password: pass.value } });
            state.user = u;
            await startApp();
          } catch (ex) {
            err.textContent = ex.status === 429 ? "Too many attempts. Try again in 15 minutes." : "Wrong username or password.";
            err.hidden = false;
            btn.disabled = false;
            btn.textContent = "Log in";
            pass.select();
          }
        },
      },
      h("img", { class: "login-logo", src: LOGO, alt: "" }),
      h("p", { class: "eyebrow" }, h("span", { class: "live-dot" }), "Team only"),
      h("h1", { class: "display" }, "Kairos ", h("span", { class: "gold-text", text: "Dashboard." })),
      h("div", { class: "field" }, h("label", { class: "label", for: "l-user", text: "Username" }), user),
      h("div", { class: "field" }, h("label", { class: "label", for: "l-pass", text: "Password" }), pass),
      btn,
      err
    );
    app.className = "";
    app.replaceChildren(h("main", { class: "login" }, form));
    user.focus();
  }

  /* ---------- app shell ---------- */
  let els = {};
  function renderShell() {
    const initial = (state.user.name || "?").slice(0, 1).toUpperCase();
    els.stats = h("div", { class: "stats", role: "tablist", "aria-label": "Filter by status" });
    els.list = h("div", { class: "list" });
    els.updated = h("span");
    els.search = h("input", {
      class: "input",
      type: "search",
      placeholder: "Search game, Discord, message…",
      "aria-label": "Search requests",
      oninput: (e) => {
        state.query = e.target.value.trim().toLowerCase();
        renderList();
      },
    });
    els.count = h("span", { class: "toolbar-note" });

    app.className = "";
    app.replaceChildren(
      h(
        "header",
        { class: "topbar" },
        h(
          "div",
          { class: "topbar-inner" },
          h("a", { class: "brand", href: "/" }, h("img", { src: LOGO, alt: "" }), h("span", {}, "Kairos ", h("b", { text: "Studios" })), h("span", { class: "brand-tag", text: "Dashboard" })),
          h(
            "div",
            { class: "topbar-right" },
            h("span", { class: "who" }, h("span", { class: "who-dot", text: initial }), h("span", { text: state.user.name })),
            h("button", { class: "icon-btn", type: "button", title: "Change password", "aria-label": "Change password", onclick: openPasswordModal }, icon("key")),
            h("button", { class: "icon-btn", type: "button", title: "Log out", "aria-label": "Log out", onclick: logout }, icon("logout"))
          )
        )
      ),
      h(
        "main",
        { class: "page" },
        h(
          "div",
          { class: "page-head" },
          h("div", {}, h("p", { class: "eyebrow" }, h("span", { class: "live-dot" }), "Contact form"), h("h1", { class: "display" }, "Incoming ", h("span", { class: "gold-text", text: "requests." }))),
          h("div", { class: "page-meta" }, els.updated, h("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: () => load(true) }, icon("refresh"), "Refresh"))
        ),
        els.stats,
        h("div", { class: "toolbar" }, h("label", { class: "search" }, icon("search"), els.search), els.count),
        els.list
      )
    );
  }

  function renderStats() {
    const counts = { all: state.requests.length };
    for (const s of STATUSES) counts[s.id] = 0;
    for (const r of state.requests) counts[r.status] = (counts[r.status] || 0) + 1;
    const cards = [{ id: "all", label: "All" }, ...STATUSES].map((s) =>
      h(
        "button",
        {
          class: `stat${state.filter === s.id ? " is-active" : ""}`,
          type: "button",
          role: "tab",
          "aria-selected": String(state.filter === s.id),
          dataset: { status: s.id },
          onclick: () => {
            state.filter = s.id;
            renderStats();
            renderList();
          },
        },
        h("span", { class: `stat-label ${s.id === "all" ? "" : "s-" + s.id}` }, s.id === "all" ? null : h("span", { class: "dot" }), h("span", { class: "muted", text: s.label })),
        h("span", { class: "stat-num", text: fmt(counts[s.id] || 0) })
      )
    );
    els.stats.replaceChildren(...cards);
    const fresh = counts.new || 0;
    document.title = fresh ? `(${fresh}) Kairos Dashboard` : "Kairos Dashboard";
  }

  function visibleRequests() {
    const q = state.query;
    return state.requests.filter((r) => {
      if (state.filter !== "all" && r.status !== state.filter) return false;
      if (!q) return true;
      return [gameName(r), r.discord, r.email, r.role, r.game_link, r.preview, r.goal_other, ...(r.goals || [])].some((v) => String(v || "").toLowerCase().includes(q));
    });
  }

  function renderList() {
    const rows = visibleRequests();
    els.count.textContent = `${rows.length} of ${state.requests.length}`;
    if (!state.requests.length) {
      els.list.replaceChildren(
        h(
          "div",
          { class: "empty" },
          h("span", { class: "empty-icon" }, icon("inbox")),
          h("h3", { text: "No requests yet." }),
          h("p", { class: "muted", text: "Everything sent through the contact form on kairosstudioss.com shows up here." })
        )
      );
      return;
    }
    const head = h("div", { class: "list-head", "aria-hidden": "true" }, ["Game", "Contact", "Looking for", "Playing", "Received", "Status"].map((t) => h("span", { text: t })));
    const items = rows.map((r) => {
      const g = state.games[r.universe_id] || {};
      return h(
        "button",
        {
          class: `row${r.status === "new" ? " is-new" : ""}${state.selected === r.id ? " is-selected" : ""}`,
          type: "button",
          onclick: () => openDrawer(r.id),
        },
        h("span", { class: "cell-game" }, gameIcon(r, 42), h("span", { class: "game-text" }, h("span", { class: "game-name", text: gameName(r) }), h("span", { class: "game-sub", text: g.visits != null ? `${compact(g.visits)} visits` : r.game_link.replace(/^https?:\/\/(www\.)?/, "") }))),
        h("span", { class: "cell-discord" }, r.discord, h("small", {}, r.role, r.email ? " · ✉ Email" : null)),
        h("span", { class: "cell-goals" }, goalChips(r.goals, r.goal_other)),
        h("span", { class: "cell-num" }, g.playing != null ? h("span", { class: "live" }, g.playing > 0 ? h("span", { class: "live-dot" }) : null, fmt(g.playing)) : "–"),
        h("span", { class: "cell-time", title: fullDate(r.created_at), text: ago(r.created_at) }),
        h("span", { class: "cell-status" }, statusPill(r.status))
      );
    });
    els.list.replaceChildren(head, ...(items.length ? items : [h("div", { class: "empty" }, h("h3", { text: "Nothing here." }), h("p", { class: "muted", text: "No requests match this filter." }))]));
  }

  /* ---------- data ---------- */
  async function loadGames(ids) {
    const want = [...new Set(ids.filter(Boolean))];
    for (let i = 0; i < want.length; i += 50) {
      try {
        const { games } = await api(`/api/games?ids=${want.slice(i, i + 50).join(",")}`);
        Object.assign(state.games, games);
      } catch (_) {
        /* stats are a bonus */
      }
    }
  }

  async function load(manual) {
    try {
      const before = new Set(state.requests.map((r) => r.id));
      const { requests } = await api("/api/requests");
      const added = state.lastLoad ? requests.filter((r) => !before.has(r.id)).length : 0;
      state.requests = requests;
      state.lastLoad = new Date();
      renderStats();
      renderList();
      els.updated.textContent = `Updated ${state.lastLoad.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
      if (added) toast(`${added} new request${added > 1 ? "s" : ""}`);
      else if (manual) toast("Up to date");
      await loadGames(requests.map((r) => r.universe_id));
      renderList();
    } catch (ex) {
      if (ex.status !== 401) toast("Couldn't load requests", "error");
    }
  }

  async function startApp() {
    renderShell();
    renderStats();
    renderList();
    await load();
    const m = location.hash.match(/^#r=([0-9a-f-]{36})$/);
    if (m) openDrawer(m[1]);
  }

  async function logout() {
    try {
      await api("/api/logout", { method: "POST" });
    } catch (_) {
      /* ignore */
    }
    state.user = null;
    closeDrawer(true);
    renderLogin();
  }

  /* ---------- detail drawer ---------- */
  let drawer, backdrop;
  function closeDrawer(instant) {
    state.selected = null;
    state.detail = null;
    if (location.hash) history.replaceState(null, "", location.pathname);
    if (!drawer) return;
    const d = drawer;
    const b = backdrop;
    drawer = backdrop = null;
    d.classList.remove("is-open");
    b.classList.remove("is-open");
    const done = () => {
      d.remove();
      b.remove();
    };
    instant ? done() : setTimeout(done, 400);
    document.removeEventListener("keydown", onDrawerKey);
    if (els.list) renderList();
  }
  const onDrawerKey = (e) => {
    if (e.key === "Escape" && !document.querySelector(".lightbox, .modal-wrap")) closeDrawer();
  };

  async function openDrawer(id) {
    state.selected = id;
    history.replaceState(null, "", `#r=${id}`);
    renderList();
    if (!drawer) {
      backdrop = h("div", { class: "backdrop", onclick: () => closeDrawer() });
      drawer = h("aside", { class: "drawer", role: "dialog", "aria-modal": "true", "aria-label": "Request details" });
      document.body.append(backdrop, drawer);
      requestAnimationFrame(() => {
        backdrop.classList.add("is-open");
        drawer.classList.add("is-open");
      });
      document.addEventListener("keydown", onDrawerKey);
    }
    drawer.replaceChildren(h("div", { class: "drawer-head" }, h("span", { class: "eyebrow", text: "Request" }), closeBtn()), h("div", { class: "drawer-body boot" }, h("span", { class: "spinner" })));
    try {
      const { request } = await api(`/api/requests/${id}`);
      if (state.selected !== id) return;
      state.detail = request;
      if (request.universe_id && !state.games[request.universe_id]) await loadGames([request.universe_id]);
      renderDrawer();
    } catch (ex) {
      if (ex.status === 404) {
        toast("This request no longer exists", "error");
        closeDrawer();
      } else if (ex.status !== 401) toast("Couldn't open request", "error");
    }
  }
  const closeBtn = () => h("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: () => closeDrawer() }, icon("close"));

  function renderDrawer() {
    const r = state.detail;
    const g = state.games[r.universe_id] || {};
    const link = safeRoblox(r.game_link);

    const notes = h("textarea", { class: "input", id: "d-notes", placeholder: "Only visible to the team…" });
    notes.value = r.notes || "";
    const noteInfo = h("span", { text: r.updated_by ? `Last change by ${r.updated_by} · ${ago(r.updated_at)}` : "No changes yet" });
    const saveBtn = h("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Save notes" });
    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true;
      try {
        const { request: u } = await api(`/api/requests/${r.id}`, { method: "PATCH", body: { notes: notes.value } });
        Object.assign(r, u);
        noteInfo.textContent = `Last change by ${u.updated_by} · just now`;
        toast("Notes saved");
      } catch (ex) {
        if (ex.status !== 401) toast("Couldn't save notes", "error");
      }
      saveBtn.disabled = false;
    });

    const statusBtns = STATUSES.map((s) =>
      h(
        "button",
        {
          class: `status-btn s-${s.id}${r.status === s.id ? " is-active" : ""}`,
          type: "button",
          "aria-pressed": String(r.status === s.id),
          onclick: async () => {
            if (r.status === s.id) return;
            try {
              const { request: u } = await api(`/api/requests/${r.id}`, { method: "PATCH", body: { status: s.id } });
              Object.assign(r, u);
              const row = state.requests.find((x) => x.id === r.id);
              if (row) Object.assign(row, { status: u.status, updated_at: u.updated_at, updated_by: u.updated_by });
              renderStats();
              renderList();
              renderDrawer();
              toast(`Moved to ${s.label}`);
            } catch (ex) {
              if (ex.status !== 401) toast("Couldn't change status", "error");
            }
          },
        },
        h("span", { class: "dot" }),
        s.label
      )
    );

    const shots = (r.shots || []).map((s) => {
      const src = `/api/shots/${s.key}`;
      return h("button", { class: "shot", type: "button", title: s.name, onclick: () => openLightbox(src) }, h("img", { src, alt: s.name || "Screenshot", loading: "lazy" }));
    });

    const copyBtn = (value, what) =>
      h("button", {
        class: "icon-btn",
        type: "button",
        title: `Copy ${what}`,
        "aria-label": `Copy ${what}`,
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(value);
            toast(`${what[0].toUpperCase() + what.slice(1)} copied`);
          } catch (_) {
            toast("Copy failed", "error");
          }
        },
      }, icon("copy"));

    // ready-made emails: open the team member's own mail app with subject + text filled in
    const mailTo = (subject, body) =>
      `mailto:${encodeURIComponent(r.email).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    const sign = `Best,\n${state.user.name}\nKairos Studios\nhttps://kairosstudioss.com`;
    const game = gameName(r).replace(/\[[^\]]*\]/g, "").replace(/\s{2,}/g, " ").trim() || "your game"; // "[😈TD!] Name" -> "Name"
    const mailActions = r.email
      ? h(
          "div",
          { class: "mail-actions" },
          h("a", {
            class: "btn btn-ghost btn-sm",
            href: mailTo("We added you on Discord · Kairos Studios", `Hi ${r.discord},\n\nthanks for reaching out about ${game}!\n\nWe just sent you a friend request on Discord. Accept it and we'll take it from there.\n\n${sign}`),
          }, icon("mail"), "Email: added on Discord"),
          h("a", {
            class: "btn btn-ghost btn-sm",
            href: mailTo(`About ${game} · Kairos Studios`, `Hi ${r.discord},\n\nthanks for sending us ${game}. We took a look and we'd like to help you get more out of it.\n\nWhen would be a good time to talk? Just reply to this email and we'll set up a quick call on Discord.\n\n${sign}`),
          }, icon("mail"), "Email: we want to help")
        )
      : null;

    const del = h("button", {
      class: "btn btn-ghost btn-sm btn-danger",
      type: "button",
      text: "Delete request",
      onclick: async () => {
        if (!confirm("Delete this request and its screenshots for good?")) return;
        try {
          await api(`/api/requests/${r.id}`, { method: "DELETE" });
          state.requests = state.requests.filter((x) => x.id !== r.id);
          closeDrawer();
          renderStats();
          renderList();
          toast("Request deleted");
        } catch (ex) {
          if (ex.status !== 401) toast("Couldn't delete", "error");
        }
      },
    });

    drawer.replaceChildren(
      h("div", { class: "drawer-head" }, statusPill(r.status), closeBtn()),
      h(
        "div",
        { class: "drawer-body" },
        h(
          "div",
          { class: "d-game" },
          gameIcon(r, 68),
          h(
            "div",
            {},
            h("h2", { class: "display", text: gameName(r) }),
            link ? h("a", { class: "d-link", href: link, target: "_blank", rel: "noopener noreferrer" }, "Open on Roblox", icon("ext")) : h("span", { class: "muted", text: r.game_link })
          )
        ),
        r.universe_id
          ? h(
              "div",
              { class: "d-stats" },
              h("div", { class: "d-stat" }, h("span", { text: "Playing" }), h("b", { text: fmt(g.playing) })),
              h("div", { class: "d-stat" }, h("span", { text: "Visits" }), h("b", { text: compact(g.visits) })),
              h("div", { class: "d-stat" }, h("span", { text: "Favorites" }), h("b", { text: compact(g.favorites) })),
              h("div", { class: "d-stat" }, h("span", { text: "Liked" }), h("b", { text: g.likeRatio != null ? `${g.likeRatio}%` : "–" }))
            )
          : null,
        h(
          "section",
          { class: "section" },
          h("h3", { class: "section-title", text: "Contact" }),
          h(
            "dl",
            { class: "kv" },
            h("dt", { text: "Discord" }),
            h("dd", {}, h("span", { class: "copy-row" }, h("span", { class: "mono", text: r.discord }), copyBtn(r.discord, "Discord username"))),
            r.email ? h("dt", { text: "Email" }) : null,
            r.email ? h("dd", {}, h("span", { class: "copy-row" }, h("span", { class: "mono", text: r.email }), copyBtn(r.email, "email address"))) : null,
            h("dt", { text: "Role" }),
            h("dd", { text: r.role }),
            h("dt", { text: "Received" }),
            h("dd", { text: fullDate(r.created_at) })
          ),
          mailActions
        ),
        h(
          "section",
          { class: "section" },
          h("h3", { class: "section-title", text: "Looking for" }),
          h("div", { class: "chips" }, (r.goals || []).map((x) => h("span", { class: x === "Improve monetization" ? "chip" : x === "Other" ? "chip chip-muted" : "chip chip-sky", text: x }))),
          r.goal_other ? h("p", { class: "message goal-other" }, h("span", { class: "muted", text: "Other: " }), r.goal_other) : null
        ),
        h("section", { class: "section" }, h("h3", { class: "section-title", text: "Message" }), r.message ? h("p", { class: "message", text: r.message }) : h("p", { class: "muted", text: "No message." })),
        shots.length ? h("section", { class: "section" }, h("h3", { class: "section-title", text: `Screenshots · ${shots.length}` }), h("div", { class: "shots" }, shots)) : null,
        h("section", { class: "section" }, h("h3", { class: "section-title", text: "Status" }), h("div", { class: "statuses" }, statusBtns)),
        h("section", { class: "section" }, h("label", { class: "section-title", for: "d-notes", text: "Internal notes" }), notes, h("div", { class: "notes-actions" }, noteInfo, saveBtn)),
        h("div", { class: "drawer-foot" }, h("span", { text: `ID ${r.id.slice(0, 8)}` }), del)
      )
    );
  }

  function openLightbox(src) {
    const box = h("div", { class: "lightbox", role: "dialog", "aria-label": "Screenshot", onclick: () => close() }, h("img", { src, alt: "Screenshot" }));
    const onKey = (e) => e.key === "Escape" && close();
    function close() {
      box.remove();
      document.removeEventListener("keydown", onKey);
    }
    document.addEventListener("keydown", onKey);
    document.body.append(box);
  }

  /* ---------- password ---------- */
  function openPasswordModal() {
    const cur = h("input", { class: "input", id: "p-cur", type: "password", autocomplete: "current-password", required: true });
    const next = h("input", { class: "input", id: "p-new", type: "password", autocomplete: "new-password", required: true, minlength: "10" });
    const again = h("input", { class: "input", id: "p-again", type: "password", autocomplete: "new-password", required: true });
    const err = h("p", { class: "form-error", hidden: true, role: "alert" });
    const submit = h("button", { class: "btn btn-gold", type: "submit", text: "Save password" });
    const onKey = (e) => e.key === "Escape" && close();
    const wrap = h(
      "div",
      { class: "modal-wrap", onclick: (e) => e.target === wrap && close() },
      h(
        "form",
        {
          class: "modal",
          onsubmit: async (e) => {
            e.preventDefault();
            err.hidden = true;
            if (next.value.length < 10) return showErr("Use at least 10 characters.");
            if (next.value !== again.value) return showErr("The new passwords don't match.");
            submit.disabled = true;
            try {
              await api("/api/password", { method: "POST", body: { current: cur.value, next: next.value } });
              close();
              toast("Password changed");
            } catch (ex) {
              showErr(ex.status === 403 ? "Your current password is wrong." : "Couldn't change the password.");
              submit.disabled = false;
            }
          },
        },
        h("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: () => close() }, icon("close")),
        h("h2", { class: "display" }, "Change ", h("span", { class: "gold-text", text: "password." })),
        h("div", { class: "field" }, h("label", { class: "label", for: "p-cur", text: "Current password" }), cur),
        h("div", { class: "field" }, h("label", { class: "label", for: "p-new", text: "New password (min. 10 characters)" }), next),
        h("div", { class: "field" }, h("label", { class: "label", for: "p-again", text: "Repeat new password" }), again),
        err,
        h("div", { class: "modal-actions" }, h("button", { class: "btn btn-ghost", type: "button", text: "Cancel", onclick: () => close() }), submit)
      )
    );
    function showErr(m) {
      err.textContent = m;
      err.hidden = false;
    }
    function close() {
      wrap.remove();
      document.removeEventListener("keydown", onKey);
    }
    document.addEventListener("keydown", onKey);
    document.body.append(wrap);
    cur.focus();
  }

  /* ---------- boot ---------- */
  (async () => {
    try {
      const { user } = await api("/api/me");
      state.user = user;
      await startApp();
    } catch (ex) {
      if (ex.status !== 401) renderLogin();
    }
  })();
  setInterval(() => {
    if (state.user && document.visibilityState === "visible") load();
  }, REFRESH_MS);
})();
