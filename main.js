// Kairos Studios — interactions
(() => {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- header: glass on scroll ---------- */
  const header = document.querySelector("[data-header]");
  const onScroll = () => header.classList.toggle("scrolled", window.scrollY > 24);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  /* ---------- mobile menu ---------- */
  const menuBtn = document.querySelector("[data-menu-btn]");
  const menu = document.getElementById("mobile-menu");
  const setMenu = (open) => {
    menuBtn.setAttribute("aria-expanded", String(open));
    menuBtn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    menu.hidden = !open;
    header.classList.toggle("scrolled", open || window.scrollY > 24);
  };
  menuBtn.addEventListener("click", () => setMenu(menu.hidden));
  menu.addEventListener("click", (e) => { if (e.target.closest("a")) setMenu(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });

  /* ---------- hero mosaic (drifting game thumbnails) ---------- */
  // Roblox universe IDs of every game in the portfolio (own + partner games)
  // universeId -> number of thumbnails saved in assets/games (thumb-<id>-<n>.jpg)
  const GAMES = {
    "10769075057": 3, // Bibi & Didi Obby
    "10773189321": 2, // Scooter For Egg!
    "10775667396": 3, // Throw Devil Fruits For Anime
    "10769759995": 3, // Cut The Grass
    "10769726836": 3, // +1 Inch Punch
    "10780607202": 3, // Snipe for Anime
    "10786738800": 3, // +1 Human Evolution
  };
  const PORTFOLIO = Object.keys(GAMES);
  const mosaic = document.querySelector("[data-mosaic]");
  const COLS = 5;
  const N = PORTFOLIO.length;
  for (let c = 0; c < COLS; c++) {
    const col = document.createElement("div");
    col.className = "mosaic-col";
    // all columns drift together; each is offset by half a tile, so the
    // neighbour pattern below holds the whole time
    col.style.animationDelay = `-${(c * 120) / (N * 2) / 2}s`;
    // Latin-square layout: tile (row r, column c) shows game (r + 2c) mod N.
    // Above/below, left/right and diagonal neighbours are always different games,
    // and a game only repeats in a column after all others have passed.
    // The thumbnail variant changes per column and per cycle.
    const list = [];
    for (let r = 0; r < N * 2; r++) {
      const id = PORTFOLIO[(r + 2 * c) % N];
      const variant = (c + Math.floor(r / N)) % GAMES[id];
      list.push(`assets/games/thumb-${id}-${variant}.jpg`);
    }
    // duplicate for a seamless loop
    [...list, ...list].forEach((src) => {
      const img = document.createElement("img");
      img.src = src;
      img.alt = "";
      img.decoding = "async";
      col.appendChild(img);
    });
    mosaic.appendChild(col);
  }

  /* ---------- odometer counters ---------- */
  const compact = (n) => {
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
    return String(n);
  };
  const buildOdometer = (el) => {
    const value = Number(el.dataset.odo);
    const text = (el.dataset.format === "compact" ? compact(value) : value.toLocaleString("en-US")) + (el.dataset.suffix || "");
    el.textContent = "";
    el.setAttribute("aria-label", text);
    const reels = [];
    for (const ch of text) {
      if (/\d/.test(ch)) {
        const digit = document.createElement("span");
        digit.className = "odo-digit";
        digit.setAttribute("aria-hidden", "true");
        const reel = document.createElement("span");
        reel.className = "odo-reel";
        for (let i = 0; i <= 9; i++) {
          const s = document.createElement("span");
          s.textContent = i;
          reel.appendChild(s);
        }
        digit.appendChild(reel);
        el.appendChild(digit);
        reels.push({ reel, target: Number(ch) });
      } else {
        const s = document.createElement("span");
        s.setAttribute("aria-hidden", "true");
        s.textContent = ch;
        el.appendChild(s);
      }
    }
    return reels;
  };
  const odometers = [...document.querySelectorAll("[data-odo]")].map((el) => ({ el, reels: buildOdometer(el), spun: false }));
  const spin = (o) => {
    o.spun = true;
    o.reels.forEach(({ reel, target }, i) => {
      reel.style.transitionDelay = `${i * 70}ms`;
      reel.style.transform = `translateY(-${target}em)`;
    });
  };
  // Re-render an odometer with a new value; rolls to it if it was already visible.
  const setOdometer = (el, value) => {
    const o = odometers.find((x) => x.el === el);
    if (!o || Number(el.dataset.odo) === value) return;
    el.dataset.odo = value;
    o.reels = buildOdometer(el);
    if (o.spun) requestAnimationFrame(() => requestAnimationFrame(() => spin(o)));
  };

  /* ---------- reveal on scroll ---------- */
  if (reduceMotion || !("IntersectionObserver" in window)) {
    document.querySelectorAll("[data-reveal]").forEach((el) => el.classList.add("is-visible"));
    odometers.forEach(spin);
  } else {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          io.unobserve(entry.target);
        });
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.12 }
    );
    document.querySelectorAll("[data-reveal]").forEach((el) => io.observe(el));

    const odoIO = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const o = odometers.find((x) => x.el === entry.target);
          if (o) setTimeout(() => spin(o), 150);
          odoIO.unobserve(entry.target);
        });
      },
      { threshold: 0.4 }
    );
    odometers.forEach(({ el }) => odoIO.observe(el));
  }

  /* ---------- live player counts ----------
     Roblox's own API blocks browser requests from other sites (no CORS),
     so we read it through roproxy.com. If that fails, the numbers baked
     into the HTML stay on screen. */
  const LIVE_URL = `https://games.roproxy.com/v1/games?universeIds=${PORTFOLIO.join(",")}`;
  const fmt = (n) => n.toLocaleString("en-US");
  const refreshLive = async () => {
    try {
      const res = await fetch(LIVE_URL, { cache: "no-store" });
      if (!res.ok) return;
      const { data } = await res.json();
      if (!Array.isArray(data) || !data.length) return;
      const sum = (key) => data.reduce((t, g) => t + (Number(g[key]) || 0), 0);
      const totals = { playing: sum("playing"), visits: sum("visits"), favorites: sum("favoritedCount") };
      document.querySelectorAll("[data-live]").forEach((el) => {
        const v = totals[el.dataset.live];
        if (v != null) setOdometer(el, v);
      });
      data.forEach((g) => {
        document.querySelectorAll(`[data-game="${g.id}"] [data-field]`).forEach((el) => {
          const f = el.dataset.field;
          if (f === "playing") {
            el.textContent = fmt(g.playing);
            // hide the "playing" badge while nobody is online
            const badge = el.closest("[data-badge]");
            if (badge) badge.hidden = !g.playing;
          }
          if (f === "visits") el.textContent = compact(g.visits);
          if (f === "favorites") el.textContent = compact(g.favoritedCount);
        });
      });
    } catch (_) {
      /* offline or proxy down: keep static numbers */
    }
  };
  refreshLive();
  setInterval(refreshLive, 60_000);

  // community size = members of the Kairos Roblox group (changes slowly, so every 5 min is plenty)
  const GROUP_URL = "https://groups.roproxy.com/v1/groups/292876607";
  const refreshMembers = async () => {
    try {
      const res = await fetch(GROUP_URL, { cache: "no-store" });
      if (!res.ok) return;
      const n = Number((await res.json()).memberCount);
      if (n) document.querySelectorAll('[data-live="members"]').forEach((el) => setOdometer(el, n));
    } catch (_) {
      /* keep the number baked into the HTML */
    }
  };
  refreshMembers();
  setInterval(refreshMembers, 300_000);

  /* ---------- contact form (modal) ----------
     FORM_ENDPOINT receives the form as multipart/form-data: our Cloudflare Worker
     (worker/ in this repo) stores it for the team dashboard.
     If it is empty the form runs in preview mode and sends nothing. */
  const FORM_ENDPOINT = "https://dashboard.kairosstudioss.com/api/submit";
  const MAX_FILES = 5;
  const MAX_MB = 10;

  const modal = document.getElementById("contact-modal");
  const form = modal.querySelector("[data-contact-form]");
  const success = modal.querySelector("[data-success]");
  const errorBox = form.querySelector("[data-form-error]");
  const submitBtn = form.querySelector("[data-submit]");
  const fileInput = form.querySelector("[data-files]");
  const fileList = form.querySelector("[data-file-list]");
  const dropzone = form.querySelector("[data-dropzone]");
  let files = [];
  const otherBox = form.querySelector("[data-goal-other]");
  const otherInput = form.querySelector("[data-goal-other-input]");
  // "Other" reveals a short text field
  otherBox.addEventListener("change", () => {
    otherInput.hidden = !otherBox.checked;
    if (otherBox.checked) otherInput.focus();
    else { otherInput.value = ""; otherInput.classList.remove("is-invalid"); }
  });

  const showError = (msg) => { errorBox.textContent = msg; errorBox.hidden = !msg; };

  const resetForm = () => {
    form.reset();
    files = [];
    renderFiles();
    showError("");
    form.querySelectorAll(".is-invalid").forEach((el) => el.classList.remove("is-invalid"));
    otherInput.hidden = true;
    form.hidden = false;
    success.hidden = true;
    submitBtn.disabled = false;
    submitBtn.textContent = "Send request";
  };

  const openModal = () => {
    if (!success.hidden) resetForm();
    modal.showModal();
    // focus the panel itself, so no field or button starts highlighted
    modal.querySelector(".modal-panel").focus();
    document.documentElement.classList.add("modal-open");
  };
  modal.addEventListener("close", () => document.documentElement.classList.remove("modal-open"));
  document.querySelectorAll("[data-contact]").forEach((btn) =>
    btn.addEventListener("click", (e) => { e.preventDefault(); setMenu(false); openModal(); })
  );
  modal.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", () => modal.close()));
  // click on the dark backdrop closes the modal
  modal.addEventListener("click", (e) => { if (e.target === modal) modal.close(); });

  /* screenshots: picker + drag & drop, with previews */
  function renderFiles() {
    fileList.querySelectorAll("img").forEach((img) => URL.revokeObjectURL(img.src));
    fileList.textContent = "";
    files.forEach((file, i) => {
      const li = document.createElement("li");
      const img = document.createElement("img");
      img.src = URL.createObjectURL(file);
      img.alt = file.name;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.setAttribute("aria-label", `Remove ${file.name}`);
      rm.textContent = "×";
      rm.addEventListener("click", () => { files.splice(i, 1); renderFiles(); });
      li.append(img, rm);
      fileList.appendChild(li);
    });
  }
  const addFiles = (list) => {
    showError("");
    for (const file of list) {
      if (!file.type.startsWith("image/")) { showError("Only image files can be uploaded."); continue; }
      if (file.size > MAX_MB * 1024 * 1024) { showError(`${file.name} is larger than ${MAX_MB} MB.`); continue; }
      if (files.length >= MAX_FILES) { showError(`You can upload up to ${MAX_FILES} screenshots.`); break; }
      files.push(file);
    }
    renderFiles();
  };
  fileInput.addEventListener("change", () => { addFiles(fileInput.files); fileInput.value = ""; });
  ["dragenter", "dragover"].forEach((t) => dropzone.addEventListener(t, (e) => { e.preventDefault(); dropzone.classList.add("is-over"); }));
  ["dragleave", "drop"].forEach((t) => dropzone.addEventListener(t, (e) => { e.preventDefault(); dropzone.classList.remove("is-over"); }));
  dropzone.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

  /* validation + submit */
  // accepts roblox.com/games/<id>/... and roblox.com/share?code=... links
  const isRobloxGameLink = (value) => {
    try {
      const url = new URL(value.trim());
      const robloxHost = url.hostname === "roblox.com" || url.hostname.endsWith(".roblox.com");
      return robloxHost && (/^\/games\/\d+/.test(url.pathname) || (url.pathname.startsWith("/share") && url.searchParams.has("code")));
    } catch (_) {
      return false;
    }
  };
  form.addEventListener("input", (e) => {
    e.target.classList.remove("is-invalid");
    e.target.closest("[data-goal]")?.classList.remove("is-invalid");
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    showError("");
    let firstBad = null;
    form.querySelectorAll("[required]").forEach((el) => {
      const bad = !el.checkValidity();
      el.classList.toggle("is-invalid", bad);
      if (bad && !firstBad) firstBad = el;
    });
    const goal = form.querySelector("[data-goal]");
    const goalPicked = !!form.querySelector('input[name="goal"]:checked');
    goal.classList.toggle("is-invalid", !goalPicked);
    if (!goalPicked && !firstBad) firstBad = goal.querySelector("input");
    if (otherBox.checked && !otherInput.value.trim()) {
      otherInput.classList.add("is-invalid");
      if (!firstBad) firstBad = otherInput;
    }
    if (firstBad) { showError("Please fill in the highlighted fields."); firstBad.focus(); return; }
    const game = form.elements.game_link;
    if (!isRobloxGameLink(game.value)) {
      game.classList.add("is-invalid");
      showError("Please enter a link to your Roblox game, e.g. https://www.roblox.com/games/...");
      game.focus();
      return;
    }
    const email = form.elements.email;
    email.value = email.value.trim();
    if (email.value && !email.checkValidity()) {
      email.classList.add("is-invalid");
      showError("Please check your email address, or leave it empty.");
      email.focus();
      return;
    }

    const showSuccess = (preview) => {
      form.hidden = true;
      success.hidden = false;
      success.querySelector("[data-preview-note]").hidden = !preview;
    };
    // bots fill the hidden field: pretend it worked, send nothing
    if (form.elements.website.value) return showSuccess(false);
    if (!FORM_ENDPOINT) return showSuccess(true);

    const data = new FormData(form);
    data.delete("screenshots");
    data.delete("website");
    files.forEach((f) => data.append("screenshots", f, f.name));
    submitBtn.disabled = true;
    submitBtn.textContent = "Sending...";
    try {
      const res = await fetch(FORM_ENDPOINT, { method: "POST", body: data, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(String(res.status));
      showSuccess(false);
    } catch (err) {
      showError(err.message === "429"
        ? "You've already sent a few requests. Please try again in an hour."
        : "Something went wrong. Please try again in a moment.");
      submitBtn.disabled = false;
      submitBtn.textContent = "Send request";
    }
  });

  /* ---------- footer year ---------- */
  const year = document.querySelector("[data-year]");
  if (year) year.textContent = new Date().getFullYear();
})();
