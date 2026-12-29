// Quire ▸ Settings… (⌘,): app-wide preferences and the defaults for new documents.
import { onCleanup, onMount, Show } from "solid-js";
import { covered, useModal } from "./a11y";
import { directPdf } from "./api";
import { Check, Field, Select } from "./controls";
import { FontPicker, LANGS, Num, Text } from "./Inspector";
import { KeyboardPane } from "./KeyboardPane";
import { type Pane, Panes } from "./Panes";
import { presetOf } from "./typography";
import {
  type CanvasPattern,
  type MathEditor,
  type Prefs,
  prefs,
  resetPrefs,
  setPref,
  setSettingsOpen,
  settingsOpen,
  type Theme,
} from "./settings";
import { Icon } from "./icons";
import { railOpen, setRailOpen } from "./notebook";
import { languages, loadAllLanguages, systemLocale, t } from "./i18n";

const PAPERS: [string, string][] = ["A4", "A3", "A5", "Letter", "Legal"].map((p) => [p, p]);

export function SettingsDialog() {
  return (
    <Show when={settingsOpen()}>
      <Dialog />
    </Show>
  );
}

function Dialog() {
  const close = () => setSettingsOpen(false);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !covered(el)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  };
  onMount(() => {
    window.addEventListener("keydown", onKey, true);
    // the list offers every language: fetch the ones not in use
    void loadAllLanguages();
  });
  onCleanup(() => window.removeEventListener("keydown", onKey, true));
  const toggle = (key: keyof Prefs) => (on: boolean) => setPref(key, on as never);
  const panes: Pane[] = [
    {
      id: "general",
      title: () => t("settings.general"),
      icon: "settings",
      body: () => (
        <>
          <Field label={t("settings.language")}>
            <Select
              value={languages().some((l) => l.id === prefs.uiLang) ? prefs.uiLang : "system"}
              options={[
                [
                  "system",
                  t("settings.languageSystem", {
                    language: languages().find((l) => l.id === systemLocale())?.name ?? systemLocale(),
                  }),
                ],
                ...languages().map((l): [string, string] => [l.id, l.name]),
              ]}
              onChange={(v) => setPref("uiLang", v)}
            />
          </Field>
          <button class="insp-button pane-end" onClick={() => (resetPrefs(), setRailOpen(true))}>
            {t("settings.restoreDefaults")}
          </button>
        </>
      ),
    },
    {
      id: "appearance",
      title: () => t("settings.appearance"),
      icon: "guides",
      body: () => (
        <>
          <Field label={t("settings.theme")}>
            <Select<Theme>
              value={prefs.theme}
              options={[
                ["system", t("settings.themeSystem")],
                ["light", t("settings.themeLight")],
                ["dark", t("settings.themeDark")],
              ]}
              onChange={(v) => setPref("theme", v)}
            />
          </Field>
          <Check checked={prefs.darkPage} label={t("settings.darkPage")} onChange={toggle("darkPage")} />
          <p class="settings-note">{t("settings.darkPageNote")}</p>
          <Check checked={prefs.flatUnits} label={t("settings.inlineUnits")} onChange={toggle("flatUnits")} />
          <Field label={t("settings.canvasBackground")}>
            <Select<CanvasPattern>
              value={prefs.canvasPattern}
              options={[
                ["dots", t("settings.patternDots")],
                ["grid", t("settings.patternGrid")],
                ["lines", t("settings.patternLines")],
                ["plain", t("settings.patternPlain")],
              ]}
              onChange={(v) => setPref("canvasPattern", v)}
            />
          </Field>
          <Check checked={prefs.pageBreaks} label={t("settings.pageGuides")} onChange={toggle("pageBreaks")} />
          <Check checked={railOpen()} label={t("settings.panelIcons")} onChange={setRailOpen} />
        </>
      ),
    },
    {
      id: "editing",
      title: () => t("settings.editing"),
      icon: "format",
      body: () => (
        <>
          <Check checked={prefs.latex} label={t("settings.latex")} onChange={toggle("latex")} />
          <Field label={t("settings.mathEditor")}>
            <Select<MathEditor>
              value={prefs.mathEditor}
              options={[
                ["inPlace", t("settings.mathInPlace")],
                ["linear", t("settings.mathLinear")],
              ]}
              onChange={(v) => setPref("mathEditor", v)}
            />
          </Field>
          <p class="settings-note">{t("settings.mathEditorNote")}</p>
          <Check checked={prefs.nameNotes} label={t("settings.nameNotes")} onChange={toggle("nameNotes")} />
          <Check checked={prefs.showChanges} label={t("settings.showChanges")} onChange={toggle("showChanges")} />
          <Check checked={prefs.tooltips} label={t("settings.tooltips")} onChange={toggle("tooltips")} />
          <Check checked={prefs.shiftContent} label={t("settings.shiftContent")} onChange={toggle("shiftContent")} />
        </>
      ),
    },
    { id: "keyboard", title: () => t("settings.keyboard"), icon: "keyboard", body: () => <KeyboardPane /> },
    {
      id: "pdfExport",
      title: () => t("settings.pdfExport"),
      icon: "export",
      body: () => (
        <>
          <Field label={t("settings.imageResolution")}>
            <Select
              value={String(prefs.exportDpi)}
              options={[
                ["300", t("settings.dpi300")],
                ["150", t("settings.dpi150")],
                ["0", t("settings.originalImages")],
              ]}
              onChange={(v) => setPref("exportDpi", Number(v))}
            />
          </Field>
          <Show when={directPdf}>
            <Check
              checked={prefs.compressPhotos}
              label={t("settings.compressPhotos")}
              onChange={toggle("compressPhotos")}
            />
          </Show>
        </>
      ),
    },
    {
      id: "newDocuments",
      title: () => t("settings.newDocuments"),
      icon: "newDoc",
      body: () => (
        <>
          <div class="insp-row">
            <Field label={t("settings.paper")}>
              <Select value={prefs.paper} options={PAPERS} onChange={(v) => setPref("paper", v)} />
            </Field>
            <Field label={t("settings.opensIn")}>
              <Select<Prefs["view"]>
                value={prefs.view}
                options={[
                  ["pages", t("settings.viewPages")],
                  ["canvas", t("settings.viewCanvas")],
                ]}
                onChange={(v) => setPref("view", v)}
              />
            </Field>
          </div>
          {/* stored as before: "" for the default face, else the family's name */}
          <FontPicker value={prefs.font} onChange={(v) => setPref("font", presetOf(v) === "serif" ? "" : v)} />
          <div class="insp-row">
            <Field label={t("settings.sizePt")}>
              <Num
                value={prefs.size || undefined}
                placeholder="10.5"
                step={0.5}
                onCommit={(v) => setPref("size", v && v > 0 ? v : 0)}
              />
            </Field>
            <Field label={t("settings.decimals")}>
              <Num
                value={prefs.decimals}
                onCommit={(v) => setPref("decimals", v === undefined ? 4 : Math.max(0, Math.min(15, v)))}
              />
            </Field>
          </div>
          <div class="insp-row">
            <Field label={t("settings.author")}>
              <Text value={prefs.author} onCommit={(v) => setPref("author", v.trim())} />
            </Field>
            <Field label={t("settings.company")}>
              <Text value={prefs.company} onCommit={(v) => setPref("company", v.trim())} />
            </Field>
          </div>
          <Field label={t("settings.docLanguage")}>
            <Select
              value={prefs.lang}
              options={[["", t("settings.docLanguageSystem")], ...LANGS]}
              onChange={(v) => setPref("lang", v)}
            />
          </Field>
        </>
      ),
    },
  ];
  let el!: HTMLDivElement;
  useModal(() => el);
  return (
    <div class="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class="settings with-panes" role="dialog" aria-modal="true" aria-labelledby="settings-title" ref={el}>
        <header role="none">
          <h2 id="settings-title">{t("settings.title")}</h2>
          <button class="settings-close" onClick={close} aria-label={t("settings.close")}>
            <Icon name="close" />
          </button>
        </header>
        <Panes name="settings" label={t("settings.title")} panes={panes} />
      </div>
    </div>
  );
}
