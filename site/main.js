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
  const curve = $("[data-curve]");
  const peak = $("[data-peak]");
  const label = $("[data-peak-label]");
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

    // the moment diagram: a parabola on a scale that keeps the limit in view, and the limit itself
    const scale = Math.max(80, m * 1.15);
    const y = (v) => 96 - (80 * v) / scale;
    const top = y(m);
    curve.setAttribute("d", `M10 96 Q 160 ${2 * top - 96} 310 96 Z`);
    peak.setAttribute("cy", String(top));
    label.setAttribute("y", String(Math.min(90, top + 17)));
    label.textContent = `${fmt(m, 2)} kN·m`;
    const limit = $("[data-limit]");
    const limitLabel = $("[data-limit-label]");
    limit.setAttribute("y1", String(y(LIMIT)));
    limit.setAttribute("y2", String(y(LIMIT)));
    limitLabel.setAttribute("y", String(y(LIMIT) - 4));

    const holds = m <= LIMIT;
    verdict.textContent = holds ? "✓ holds" : "✗ does not hold";
    verdict.toggleAttribute("data-fail", !holds);
    badge.textContent = holds ? "✓ 1 check" : "✗ 1 check fails";
    badge.toggleAttribute("data-fail", !holds);
    curve.toggleAttribute("data-fail", !holds);
    peak.toggleAttribute("data-fail", !holds);
  }
  L.addEventListener("input", update);
  q.addEventListener("input", update);
  update();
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
  const hero = $("[data-os-button]");
  if (mine) {
    $(`.dl[data-platform="${mine}"]`)?.setAttribute("data-mine", "");
    const h3 = $(`.dl[data-platform="${mine}"] h3`);
    if (h3)
      h3.insertAdjacentHTML(
        "beforeend",
        '<span class="dl__mine">Your computer</span>',
      );
    if (hero) hero.textContent = `Download for ${NAMES[mine]}`;
  } else if (hero && /iphone|ipad|android/i.test(navigator.userAgent)) {
    hero.textContent = "Download for desktop";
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
    // the hero's button downloads too, once the file is known
    if (mine && hero) {
      const link = $(`[data-asset="${mine}"]`);
      if (link && link.href.includes("/download/")) hero.href = link.href;
    }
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
