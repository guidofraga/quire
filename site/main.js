// Quire's product page: the live beam sheet, the units error in three languages, downloads for
// the visitor's computer, and a gentle reveal on scroll. Everything works without it too.
"use strict";

document.documentElement.classList.add("js");

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

// ---------- The live sheet: M_d = q_d·L²/8, checked against 60 kN·m ----------

const LIMIT = 60;
const fmt = (n, digits) => {
  const s = n.toFixed(digits);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
};

function sheet() {
  const L = $('[data-in="L"]');
  const q = $('[data-in="q"]');
  if (!L || !q) return;
  const out = (k) => $(`[data-out="${k}"]`);
  const result = out("M");
  const plot = $("[data-plot]");
  const verdict = $("[data-verdict]");
  const badge = $("[data-check]");
  let flash;

  function update() {
    const l = Number(L.value);
    const w = Number(q.value);
    const m = (w * l * l) / 8;
    out("L").textContent = fmt(l, 2);
    out("q").textContent = fmt(w, 1);
    result.textContent = fmt(m, 3);
    result.setAttribute("data-flash", "");
    clearTimeout(flash);
    flash = setTimeout(() => result.removeAttribute("data-flash"), 60);

    drawPlot(plot, l, w, m);

    const holds = m <= LIMIT;
    verdict.textContent = holds ? "✓ holds" : "✗ does not hold";
    verdict.toggleAttribute("data-fail", !holds);
    badge.textContent = holds ? "✓ 1 check" : "✗ 1 check fails";
    badge.toggleAttribute("data-fail", !holds);
  }
  L.addEventListener("input", update);
  q.addEventListener("input", update);
  update();
}

// ---------- The moment diagram, drawn the way the app draws a plot ----------

const SVG = "http://www.w3.org/2000/svg";

/** Round tick values, about `count` of them, as the app's plots choose them. */
function ticks(lo, hi, count) {
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step)
    out.push(Number(v.toFixed(6)));
  return out;
}

function el(name, attrs, text) {
  const e = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text != null) e.textContent = text;
  return e;
}

function drawPlot(svg, L, q, M) {
  const W = 320;
  const H = 170;
  const left = 34;
  const right = 8;
  const top = 14;
  const bottom = 34;
  const yMax = ticks(0, Math.max(M, LIMIT) * 1.12, 4).at(-1);
  const xT = ticks(0, L, 5).filter((v) => v <= L);
  const yT = ticks(0, yMax, 4);
  const sx = (x) => left + (x / L) * (W - left - right);
  const sy = (y) => H - bottom - (y / yMax) * (H - top - bottom);

  const grid = el("g", { class: "grid" });
  for (const t of yT)
    grid.append(el("line", { x1: left, x2: W - right, y1: sy(t), y2: sy(t) }));
  for (const t of xT)
    grid.append(el("line", { y1: top, y2: H - bottom, x1: sx(t), x2: sx(t) }));

  const axis = el("g", { class: "axis" });
  axis.append(
    el("line", { x1: left, x2: W - right, y1: H - bottom, y2: H - bottom }),
  );
  axis.append(el("line", { x1: left, x2: left, y1: top, y2: H - bottom }));

  const tickText = el("g", { class: "ticks" });
  for (const t of xT)
    tickText.append(
      el(
        "text",
        { x: sx(t), y: H - bottom + 13, "text-anchor": "middle" },
        fmt(t, 2),
      ),
    );
  for (const t of yT)
    tickText.append(
      el(
        "text",
        { x: left - 5, y: sy(t) + 3.5, "text-anchor": "end" },
        fmt(t, 1),
      ),
    );

  const titles = el("g", { class: "titles" });
  titles.append(
    el(
      "text",
      { x: (left + W - right) / 2, y: H - 4, "text-anchor": "middle" },
      "x (m)",
    ),
  );
  titles.append(
    el(
      "text",
      {
        transform: `translate(9 ${(top + H - bottom) / 2}) rotate(-90)`,
        "text-anchor": "middle",
      },
      "M (kN·m)",
    ),
  );

  const n = 60;
  let d = "";
  for (let i = 0; i <= n; i++) {
    const x = (L * i) / n;
    d += `${i ? "L" : "M"}${sx(x).toFixed(2)} ${sy((q * x * (L - x)) / 2).toFixed(2)}`;
  }
  const limit = el("line", {
    class: "limit",
    x1: left,
    x2: W - right,
    y1: sy(LIMIT),
    y2: sy(LIMIT),
  });
  const limitLabel = el(
    "text",
    { class: "limit-label", x: W - right - 2, y: sy(LIMIT) - 4 },
    "limit",
  );
  const series = el("path", { class: "series", d });
  const marker = el("circle", {
    class: "marker",
    cx: sx(L / 2),
    cy: sy(M),
    r: 3.5,
  });
  const label = el(
    "text",
    { class: "marker-label", x: sx(L / 2), y: sy(M) - 7 },
    `${fmt(M, 2)} kN·m`,
  );

  svg.replaceChildren(
    grid,
    axis,
    tickText,
    titles,
    limit,
    limitLabel,
    series,
    marker,
    label,
  );
}

// ---------- The units error, in the languages the app speaks ----------

const ERRORS = {
  en: "cannot add a length (m) and a force (N)",
  pt: "não é possível somar um comprimento (m) e uma força (N)",
  es: "no se puede sumar una longitud (m) y una fuerza (N)",
};

function unitsDemo() {
  const demo = $("[data-units-demo]");
  if (!demo) return;
  const message = $("[data-units-error]", demo);
  for (const b of $$("[data-lang]", demo))
    b.addEventListener("click", () => {
      for (const o of $$("[data-lang]", demo))
        o.setAttribute("aria-pressed", String(o === b));
      message.textContent = ERRORS[b.dataset.lang];
      message.lang = b.dataset.lang === "pt" ? "pt-BR" : b.dataset.lang;
    });
}

// ---------- Downloads: the visitor's platform first, straight to the file ----------

function platform() {
  const ua =
    navigator.userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent;
  if (/iphone|ipad|android/i.test(navigator.userAgent)) return null;
  if (/mac/i.test(ua)) return "mac";
  if (/win/i.test(ua)) return "win";
  if (/linux|x11/i.test(ua)) return "linux";
  return null;
}
const NAMES = { mac: "macOS", win: "Windows", linux: "Linux" };
const PICK = {
  mac: (n) => /universal\.dmg$/.test(n) || /\.dmg$/.test(n),
  win: (n) => /\.msi$/.test(n),
  linux: (n) => /\.AppImage$/.test(n),
};

async function downloads() {
  const mine = platform();
  // the hero's and the closing section's download buttons
  const buttons = $$("[data-os-button]");
  if (mine) {
    $(`.dl[data-platform="${mine}"]`)?.setAttribute("data-mine", "");
    const h3 = $(`.dl[data-platform="${mine}"] h3`);
    if (h3)
      h3.insertAdjacentHTML(
        "beforeend",
        '<span class="dl__mine">Your computer</span>',
      );
    for (const b of buttons) b.textContent = `Download for ${NAMES[mine]}`;
  } else if (/iphone|ipad|android/i.test(navigator.userAgent)) {
    for (const b of buttons) b.textContent = "Download for desktop";
  }

  try {
    const res = await fetch(
      "https://api.github.com/repos/guidofraga/quire/releases/latest",
      {
        headers: { Accept: "application/vnd.github+json" },
      },
    );
    if (!res.ok) return;
    const release = await res.json();
    const version = String(release.tag_name || "").replace(/^v/, "");
    if (version) for (const v of $$("[data-version]")) v.textContent = version;
    const assets = (release.assets || []).filter(
      (a) => !a.name.endsWith(".sig"),
    );
    for (const key of Object.keys(PICK)) {
      const asset = assets.find((a) => PICK[key](a.name));
      const link = $(`[data-asset="${key}"]`);
      if (asset && link) link.href = asset.browser_download_url;
    }
    // they download straight away too, once the file is known
    const link = mine && $(`[data-asset="${mine}"]`);
    if (link && link.href.includes("/download/"))
      for (const b of buttons) b.href = link.href;
  } catch {
    // offline or rate-limited: the buttons keep pointing at the release page
  }
}

// ---------- Chrome ----------

function nav() {
  const bar = $("[data-nav]");
  if (!bar) return;
  const onScroll = () =>
    bar.toggleAttribute("data-scrolled", window.scrollY > 8);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
}

function reveal() {
  if (!("IntersectionObserver" in window)) return;
  const items = $$(
    ".section__head, .feature, .card, .audience, .templates li, .plan, .dl, .facts, .window",
  );
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting) {
          e.target.setAttribute("data-shown", "");
          io.unobserve(e.target);
        }
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
  );
  for (const el of items) {
    // siblings in a grid come in one after another
    const index = [...el.parentElement.children].indexOf(el);
    el.style.transitionDelay = `${Math.min(index, 6) * 60}ms`;
    el.setAttribute("data-reveal", "");
    io.observe(el);
  }
}

for (const y of $$("[data-year]"))
  y.textContent = String(new Date().getFullYear());
sheet();
unitsDemo();
downloads();
nav();
reveal();
