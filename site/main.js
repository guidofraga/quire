// Quire's product page: the units error in three languages, a light/dark switch, downloads for
// the visitor's computer, and a gentle reveal on scroll. Everything works without it too.
"use strict";

document.documentElement.classList.add("js");

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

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
  // the setup .exe installs for the current user, without asking for an administrator
  win: (n) => /-setup\.exe$/.test(n),
  "win-msi": (n) => /\.msi$/.test(n),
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
    if (version) {
      for (const v of $$("[data-version]")) v.textContent = version;
      for (const v of $$("[data-versioned]")) v.hidden = false;
    }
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

// ---------- Light or dark ----------

const systemDark = matchMedia("(prefers-color-scheme: dark)");

function themeSwitch() {
  const root = document.documentElement;
  const button = $("[data-theme-toggle]");
  // pictures pick their dark version from the system; a chosen theme overrides it
  const sources = $$('source[media*="prefers-color-scheme"]');
  const dark = () =>
    root.dataset.theme ? root.dataset.theme === "dark" : systemDark.matches;

  function show() {
    const chosen = root.dataset.theme;
    for (const s of sources)
      s.media = chosen
        ? chosen === "dark"
          ? "all"
          : "not all"
        : "(prefers-color-scheme: dark)";
    if (!button) return;
    button.toggleAttribute("data-dark", dark());
    button.setAttribute("aria-label", dark() ? "Light theme" : "Dark theme");
    button.title = button.getAttribute("aria-label");
  }

  button?.addEventListener("click", () => {
    const next = dark() ? "light" : "dark";
    // back to following the system when the choice matches it
    if ((next === "dark") === systemDark.matches) delete root.dataset.theme;
    else root.dataset.theme = next;
    try {
      if (root.dataset.theme)
        localStorage.setItem("quire-site-theme", root.dataset.theme);
      else localStorage.removeItem("quire-site-theme");
    } catch {
      // private browsing: the choice lasts for this page only
    }
    show();
  });
  systemDark.addEventListener("change", show);
  show();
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
unitsDemo();
themeSwitch();
downloads();
nav();
reveal();
