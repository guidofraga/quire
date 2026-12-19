// Updates: a quiet check after launch, a banner when a new version is out, and
// Quire ▸ Check for Updates…. Updates are signed; the updater refuses anything else.
import { createSignal, Show } from "solid-js";
import { api, isTauri } from "./api";
import { flash } from "./store";
import { t } from "./i18n";

interface Available {
  version: string;
  install: (progress: (done: number, total: number | undefined) => void) => Promise<void>;
}

const [available, setAvailable] = createSignal<Available | null>(null);
const [dismissed, setDismissed] = createSignal(false);

/** The question on its way to GitHub: a check asked for meanwhile waits for its answer. */
let asking: ReturnType<typeof import("@tauri-apps/plugin-updater").check> | null = null;

/** Ask GitHub for the latest release; `manual` reports "up to date" and errors too. */
export async function checkForUpdates(manual = false) {
  if (!isTauri) {
    if (manual) flash(t("updates.desktopOnly"));
    return;
  }
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await (asking ??= check().finally(() => (asking = null)));
    if (!update) {
      if (manual) {
        const { getVersion } = await import("@tauri-apps/api/app");
        flash(t("updates.latest", { version: await getVersion() }));
      }
      return;
    }
    // only asking again brings back a banner put off with Later, not the quiet check at launch
    // answering after it
    if (manual) setDismissed(false);
    setAvailable({
      version: update.version,
      install: async (progress) => {
        let done = 0;
        let total: number | undefined;
        await update.downloadAndInstall((e) => {
          if (e.event === "Started") total = e.data.contentLength;
          else if (e.event === "Progress") progress((done += e.data.chunkLength), total);
        });
      },
    });
  } catch (e) {
    const message = String((e as Error)?.message ?? e);
    if (!manual) return; // offline, or GitHub unreachable: only worth saying when asked
    // no release has published update information yet: nothing newer to offer
    if (/valid release JSON|404/i.test(message)) {
      const { getVersion } = await import("@tauri-apps/api/app");
      flash(t("updates.latest", { version: await getVersion() }));
    } else flash(t("errors.checkUpdates", { error: message }));
  }
}

/** The banner: what is new, Update (download, install, restart) or Later. */
export function UpdateBanner(props: { beforeRestart: () => Promise<boolean> }) {
  const [busy, setBusy] = createSignal<string | null>(null);
  // what a screen reader hears: the start, 25 / 50 / 75 %, and the end, not every percent
  const [spoken, setSpoken] = createSignal("");
  let lastQuarter = 0;
  const update = async () => {
    const a = available();
    if (!a || busy()) return;
    // busy from the first click, so a second click can't start a second install while the user is asked
    setBusy(t("updates.preparing"));
    setSpoken(t("updates.preparing"));
    lastQuarter = 0;
    try {
      // installing restarts Quire: unsaved work is saved or deliberately discarded first
      if (!(await props.beforeRestart())) {
        setBusy(null);
        return;
      }
      setBusy(t("updates.downloading"));
      setSpoken(t("updates.downloading"));
      await a.install((done, total) => {
        const percent = total ? Math.round((done / total) * 100) : 0;
        setBusy(total ? t("updates.downloadingPercent", { percent }) : t("updates.downloading"));
        const quarter = Math.floor(percent / 25);
        if (total && quarter > lastQuarter && quarter < 4) {
          lastQuarter = quarter;
          setSpoken(t("updates.downloadingPercent", { percent: quarter * 25 }));
        }
      });
      setBusy(t("updates.restarting"));
      setSpoken(t("updates.restarting"));
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (e) {
      setBusy(null);
      flash(t("errors.update", { error: (e as Error).message ?? String(e) }));
    }
  };
  return (
    <Show when={available() && !dismissed()}>
      <div class="update-banner">
        <div class="sr-only" role="status">
          {spoken()}
        </div>
        <div class="update-row">
          <span class="update-text">
            <strong>{`Quire ${available()!.version}`}</strong> {t("updates.isAvailable")}
          </span>
          {/* the release page has the notes; the update feed only carries a generic line */}
          <button
            class="update-link"
            onClick={() =>
              api
                .openReleaseNotes(available()!.version)
                .catch((e) => flash(t("errors.releaseNotes", { error: e.message ?? e })))
            }
          >
            {t("updates.whatsNew")}
          </button>
          <button
            class="btn primary"
            disabled={!!busy()}
            // the percent changes often: a reader hears the milestones from the status above
            aria-label={busy() ? t("updates.install") : undefined}
            onClick={() => void update()}
          >
            {busy() ?? t("updates.install")}
          </button>
          <Show when={!busy()}>
            <button class="btn" onClick={() => setDismissed(true)}>
              {t("updates.later")}
            </button>
          </Show>
        </div>
      </div>
    </Show>
  );
}
