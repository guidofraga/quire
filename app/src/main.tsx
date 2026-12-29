import { render } from "solid-js/web";
import { api, exportJob } from "./api";
import { App } from "./App";
import { keepFractionBars } from "./fractionBars";
import { locale, loadLanguage } from "./i18n";
import { applyTheme } from "./settings";
import "./styles.css";
import "./dark-page.css";

if (import.meta.env.DEV) {
  const errors: string[] = [];
  (window as unknown as { __errors: string[] }).__errors = errors;
  window.addEventListener("error", (e) => errors.push(`${e.message}\n${e.error?.stack ?? ""}`));
  window.addEventListener("unhandledrejection", (e) => errors.push(`rejection: ${e.reason?.stack ?? e.reason}`));
}

// a headless export's first sign of life, before anything else can fail (issue #59)
if (exportJob) void api.exportStep("starting the page").catch(() => {});

// the theme chosen in Settings before the first paint, so a forced Dark doesn't flash light
void applyTheme();

keepFractionBars(document.body);

// the interface's language, if it is not English, arrives before the first paint (so nothing shows
// in English first); on a connection that hangs, the page starts in English and changes when it does
const waited = new Promise<void>((resolve) => setTimeout(resolve, 5_000));
void Promise.race([loadLanguage(locale()), waited]).then(() => render(() => <App />, document.getElementById("root")!));
