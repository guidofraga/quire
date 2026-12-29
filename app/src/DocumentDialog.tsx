// Document settings and Page setup: the document-wide fields, in dialogs of their own.
import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { covered, useModal } from "./a11y";
import { addBackground, pickAsset, setDocumentDisplay } from "./actions";
import { documentDisplay, type ResultDisplay } from "./resultDisplay";
import { joined } from "./fields";
import { defaultLabel, OWN_WORDS } from "./labels";
import { WordFields } from "./WordFields";
import { defaultBodySize, typeset, withTextStyle } from "./typography";
import { Check, Field, Select } from "./controls";
import { FontPicker, displayOptions, LANGS, Num, Text } from "./Inspector";
import { editHeaderFooterInView } from "./HeaderFooterBand";
import { Icon } from "./icons";
import { type Pane, Panes } from "./Panes";
import { type Key, t } from "./i18n";
import {
  type Background,
  type BandContent,
  type HeaderFooter as HeaderFooterModel,
  type HfSlot,
  HF_DEFAULT_SIZE,
  mirrored,
  PX_PER_MM,
  toPx,
} from "./pages";
import { commitEditing, flash, localized, setDocTitle, state, updateDoc } from "./store";
import type { Doc } from "./types";

const lang = () => state.doc.meta?.lang;
// ---------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------

function setPath(d: Doc, path: string[], value: unknown) {
  let obj = d as Record<string, unknown>;
  for (const k of path.slice(0, -1)) {
    if (typeof obj[k] !== "object" || obj[k] === null) obj[k] = {};
    obj = obj[k] as Record<string, unknown>;
  }
  const last = path[path.length - 1];
  if (value === undefined || value === "") delete obj[last];
  else obj[last] = value;
}

const set = (path: string[]) => (value: unknown) => updateDoc((d) => setPath(d, path, value));

/** The document's styles replaced, the key left out when nothing is left in them. */
function setStyles(d: Doc, styles: Doc["styles"]) {
  if (styles) d.styles = styles;
  else delete d.styles;
}

const docDisplay = () => (state.doc.settings as { display?: Record<string, unknown> } | undefined)?.display ?? {};

/** The document's units and decimals: here, and in the Inspector with nothing selected. */
export function UnitsField() {
  return (
    <Field label={t("inspector.units")}>
      <Select
        value={docDisplay().resultUnits === "working" ? "working" : "si"}
        options={[
          ["working", t("inspector.unitsWorking")],
          ["si", t("inspector.unitsSI")],
        ]}
        onChange={(v) => set(["settings", "display", "resultUnits"])(v === "working" ? "working" : undefined)}
      />
    </Field>
  );
}

export function DecimalsField() {
  return (
    <Field label={t("inspector.decimals")}>
      <Num
        value={docDisplay().decimals as number | undefined}
        placeholder="4"
        onCommit={set(["settings", "display", "decimals"])}
      />
    </Field>
  );
}

const WORD_GROUP: Record<keyof typeof OWN_WORDS, Key> = {
  checks: "words.checks",
  tables: "words.tables",
  solve: "words.solve",
  revisions: "words.revisions",
};

/** What Document settings holds, by category. */
function documentPanes(): Pane[] {
  const meta = () => state.doc.meta ?? {};
  const display = docDisplay;
  const units = () => (state.doc.settings as { units?: Record<string, unknown> } | undefined)?.units ?? {};
  const checks = () => (state.doc.settings as { checks?: Record<string, unknown> } | undefined)?.checks ?? {};
  const numbering = () => state.doc.styles?.numbering ?? {};
  return [
    {
      id: "properties",
      title: () => t("inspector.properties"),
      icon: "doc",
      body: () => (
        <>
          <Field label={t("inspector.title")}>
            <Text value={localized(meta().title, lang())} onCommit={setDocTitle} />
          </Field>
          <Field label={t("inspector.authors")} hint={t("inspector.authorsHint")}>
            <Text
              value={joined(meta().authors)}
              onCommit={(v) =>
                set(["meta", "authors"])(
                  v
                    ? v
                        .split(",")
                        .map((a) => a.trim())
                        .filter(Boolean)
                    : undefined,
                )
              }
            />
          </Field>
          <Field label={t("inspector.company")}>
            <Text value={meta().company as string | undefined} onCommit={set(["meta", "company"])} />
          </Field>
          <Field label={t("inspector.language")} hint={t("inspector.languageHint")}>
            <Select value={(meta().lang as string) ?? "en-US"} options={LANGS} onChange={set(["meta", "lang"])} />
          </Field>
        </>
      ),
    },
    {
      id: "typography",
      title: () => t("inspector.typography"),
      icon: "format",
      body: () => (
        <>
          <FontPicker
            value={state.doc.styles?.body?.font}
            plain={typeset(state.doc) ? undefined : t("inspector.defaultSans")}
            onChange={(font) => updateDoc((d) => setStyles(d, withTextStyle(d.styles, "body", "font", font)))}
          />
          <Field label={t("inspector.sizePt")}>
            <Num
              value={state.doc.styles?.body?.size}
              placeholder={String(defaultBodySize(state.doc))}
              step={0.5}
              onCommit={(v) =>
                updateDoc((d) => setStyles(d, withTextStyle(d.styles, "body", "size", v && v > 0 ? v : undefined)))
              }
            />
          </Field>
        </>
      ),
    },
    {
      id: "results",
      title: () => t("inspector.results"),
      icon: "math",
      body: () => (
        <>
          <Field label={t("inspector.display")} hint={t("inspector.documentDisplayHint")}>
            <Select<ResultDisplay>
              value={documentDisplay(state.doc)}
              options={displayOptions()}
              onChange={setDocumentDisplay}
            />
          </Field>
          <UnitsField />
          <div class="insp-row">
            <DecimalsField />
            <Field label={t("inspector.scientificFrom")}>
              <Num
                value={display().exponentialThreshold as number | undefined}
                placeholder="5"
                onCommit={set(["settings", "display", "exponentialThreshold"])}
              />
            </Field>
          </div>
          <Field label={t("inspector.notation")}>
            <Select
              value={(display().notation as string | undefined) ?? "auto"}
              options={[
                ["auto", t("inspector.notationAuto")],
                ["engineering", t("inspector.notationEngineering")],
                ["prefix", t("inspector.notationPrefix")],
              ]}
              onChange={(v) => set(["settings", "display", "notation"])(v === "auto" ? undefined : v)}
            />
          </Field>
          <Field label={t("inspector.sigFigs")} hint={t("inspector.sigFigsHint")}>
            <Num
              value={display().sigFigs as number | undefined}
              placeholder={t("inspector.off")}
              onCommit={(v) => set(["settings", "display", "sigFigs"])(v && v > 0 ? v : undefined)}
            />
          </Field>
          <Check
            checked={!!display().trailingZeros}
            label={t("inspector.trailingZeros")}
            onChange={(on) => set(["settings", "display", "trailingZeros"])(on || undefined)}
          />
          <Check
            checked={!!display().groupDigits}
            label={t("inspector.groupDigits")}
            onChange={(on) => set(["settings", "display", "groupDigits"])(on || undefined)}
          />
          <Check
            checked={checks().marks !== false}
            label={t("inspector.checkMarks")}
            onChange={(on) => set(["settings", "checks", "marks"])(on ? undefined : false)}
          />
          <Check
            checked={!!checks().utilisation}
            label={t("inspector.showUtilisation")}
            onChange={(on) => set(["settings", "checks", "utilisation"])(on || undefined)}
          />
          {/* documents imported from SMath write every unit quoted; a bare name is a variable */}
          <Show when={units().marked !== undefined}>
            <Check
              checked={units().marked === true}
              label={t("inspector.smathNames")}
              onChange={(on) => set(["settings", "units", "marked"])(on)}
            />
          </Show>
        </>
      ),
    },
    {
      id: "numbering",
      title: () => t("inspector.numbering"),
      icon: "list",
      body: () => (
        <>
          <Check
            checked={numbering().headings !== ""}
            label={t("inspector.numberHeadings")}
            onChange={(on) => set(["styles", "numbering", "headings"])(on ? "1.1" : "")}
          />
          <Field label={t("inspector.figureCaptions")} hint={t("inspector.figureCaptionsHint")}>
            <Text
              value={numbering().figures ?? undefined}
              placeholder={defaultLabel("figure")}
              onCommit={(v) => set(["styles", "numbering", "figures"])(v || undefined)}
            />
          </Field>
          <Field label={t("inspector.tableCaptions")}>
            <Text
              value={numbering().tables ?? undefined}
              placeholder={defaultLabel("table")}
              onCommit={(v) => set(["styles", "numbering", "tables"])(v || undefined)}
            />
          </Field>
          <Field label={t("inspector.headingRefs")} hint={t("inspector.headingRefsHint")}>
            <Text
              value={numbering().sections ?? undefined}
              placeholder={defaultLabel("section")}
              onCommit={(v) => set(["styles", "numbering", "sections"])(v || undefined)}
            />
          </Field>
        </>
      ),
    },
    {
      id: "words",
      title: () => t("words.title"),
      icon: "text",
      body: () => (
        <>
          <p class="insp-hint">{t("words.about")}</p>
          <For each={Object.entries(OWN_WORDS) as [keyof typeof OWN_WORDS, (typeof OWN_WORDS)["checks"]][]}>
            {([group, words]) => (
              <>
                <h3 class="insp-subtitle">{t(WORD_GROUP[group])}</h3>
                <WordFields words={words} />
              </>
            )}
          </For>
        </>
      ),
    },
  ];
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const FIELDS = "{page}, {pages}, {date}, {title}…";

function mm(v: string | number | undefined, fallback: number): number {
  return Math.round((toPx(v, fallback * PX_PER_MM) / PX_PER_MM) * 10) / 10;
}

const SLOTS: [HfSlot, Key][] = [
  ["left", "inspector.left"],
  ["center", "inspector.centre"],
  ["right", "inspector.right"],
];
const slotOptions = (): [HfSlot, string][] => SLOTS.map(([slot, key]) => [slot, t(key)]);

/** Each slot's field, in a band and in its even pages' band. */
type Band = "header" | "footer" | "evenHeader" | "evenFooter";
const SLOT_FIELD: Record<Band, Record<HfSlot, Key>> = {
  header: {
    left: "inspector.slot.header.left",
    center: "inspector.slot.header.center",
    right: "inspector.slot.header.right",
  },
  footer: {
    left: "inspector.slot.footer.left",
    center: "inspector.slot.footer.center",
    right: "inspector.slot.footer.right",
  },
  evenHeader: {
    left: "inspector.slot.evenHeader.left",
    center: "inspector.slot.evenHeader.center",
    right: "inspector.slot.evenHeader.right",
  },
  evenFooter: {
    left: "inspector.slot.evenFooter.left",
    center: "inspector.slot.evenFooter.center",
    right: "inspector.slot.evenFooter.right",
  },
};

/** A band's image (the band's own, or its even pages'): where it sits and how high. */
function BandImageFields(props: { path: string[]; content: BandContent | undefined; even?: boolean }) {
  const img = () => props.content?.image;
  const add = async () => {
    try {
      const src = await pickAsset();
      if (src) set([...props.path, "image"])({ src, slot: "left" });
    } catch (e) {
      flash(String(e instanceof Error ? e.message : e));
    }
  };
  return (
    <Show
      when={img()}
      fallback={
        <button class="insp-button insp-hf-add" onClick={() => void add()}>
          {t(props.even ? "inspector.addEvenImage" : "inspector.addImage")}
        </button>
      }
    >
      <div class="insp-bg">
        <Show when={state.assets[img()!.src]}>
          <img class="insp-hf-image" src={state.assets[img()!.src]} alt="" />
        </Show>
        <div class="insp-bg-fields">
          <div class="insp-row">
            <Field label={t("inspector.position")}>
              <Select
                value={img()!.slot ?? "left"}
                options={slotOptions()}
                onChange={(v) => set([...props.path, "image", "slot"])(v === "left" ? undefined : v)}
              />
            </Field>
            <Field label={t("inspector.heightMm")}>
              <Num
                value={img()!.height === undefined ? undefined : mm(img()!.height, 0)}
                placeholder={t("inspector.fit")}
                step={0.5}
                onCommit={(v) => set([...props.path, "image", "height"])(v === undefined ? undefined : `${v}mm`)}
              />
            </Field>
          </div>
          <button class="insp-link" onClick={() => set([...props.path, "image"])(undefined)}>
            {t(props.even ? "inspector.removeEvenImage" : "inspector.removeImage")}
          </button>
        </div>
      </div>
    </Show>
  );
}

/** Everything about a header or a footer: slots, even pages, type, line, distance, image. */
function HeaderFooterFields(props: { which: "header" | "footer" }) {
  const hf = () => (state.doc.page?.[props.which] as HeaderFooterModel | undefined) ?? {};
  const path = ["page", props.which];
  const first = () => (state.doc.page?.firstPage as { header?: boolean; footer?: boolean } | undefined) ?? {};
  const slots = (band: Band, at: string[], c: () => BandContent | undefined) => (
    <For each={SLOTS}>
      {([slot]) => (
        <Field label={t(SLOT_FIELD[band][slot])}>
          <Text value={c()?.[slot]} placeholder={FIELDS} onCommit={set([...at, slot])} />
        </Field>
      )}
    </For>
  );
  return (
    <>
      {slots(props.which, path, hf)}
      <Check
        checked={first()[props.which] === false}
        label={t(props.which === "header" ? "inspector.noHeaderFirst" : "inspector.noFooterFirst")}
        onChange={(on) => set(["page", "firstPage", props.which])(on ? false : undefined)}
      />
      <Check
        checked={!!hf().even}
        label={t("inspector.oddEven")}
        onChange={(on) => updateDoc((d) => setPath(d, [...path, "even"], on ? mirrored(hf()) : undefined))}
      />
      <Show when={hf().even}>
        {slots(props.which === "header" ? "evenHeader" : "evenFooter", [...path, "even"], () => hf().even)}
      </Show>
      <div class="insp-row">
        <Field label={t("inspector.sizePtShort")}>
          <Num
            value={hf().size}
            placeholder={String(HF_DEFAULT_SIZE)}
            step={0.5}
            onCommit={(v) => set([...path, "size"])(v && v > 0 ? v : undefined)}
          />
        </Field>
        <Field label={t(props.which === "header" ? "inspector.fromTop" : "inspector.fromBottom")}>
          <Num
            value={hf().distance === undefined ? undefined : mm(hf().distance, 0)}
            placeholder={t("inspector.centred")}
            step={0.5}
            onCommit={(v) => set([...path, "distance"])(v === undefined ? undefined : `${v}mm`)}
          />
        </Field>
      </div>
      <Check
        checked={!!hf().bold}
        label={t("inspector.bold")}
        onChange={(on) => set([...path, "bold"])(on || undefined)}
      />
      <Check
        checked={!!hf().rule}
        label={t(props.which === "header" ? "inspector.ruleUnder" : "inspector.ruleOver")}
        onChange={(on) => set([...path, "rule"])(on ? {} : undefined)}
      />
      <Show when={hf().rule}>
        <div class="insp-row">
          <Field label={t("inspector.linePt")}>
            <Num
              value={hf().rule?.width === undefined ? undefined : Math.round(toPx(hf().rule!.width, 0) * 75) / 100}
              placeholder="0.5"
              step={0.25}
              onCommit={(v) => set([...path, "rule", "width"])(v && v > 0 ? `${v}pt` : undefined)}
            />
          </Field>
          <Field label={t("inspector.lineColour")}>
            <Text
              value={hf().rule?.color}
              placeholder={t("inspector.asText")}
              mono
              onCommit={(v) => set([...path, "rule", "color"])(/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined)}
            />
          </Field>
        </div>
      </Show>
      <BandImageFields path={path} content={hf()} />
      <Show when={hf().even}>
        <BandImageFields path={[...path, "even"]} content={hf().even} even />
      </Show>
    </>
  );
}

/** What Page setup holds; `onPage` leaves for the header or footer on the page itself. */
function pagePanes(onPage: (band: "header" | "footer") => void): Pane[] {
  const page = () => state.doc.page ?? {};
  const margins = () => (page().margins ?? {}) as Record<string, string | number>;
  const backgrounds = () => (page().backgrounds as Background[] | undefined) ?? [];
  return [
    {
      id: "paper",
      title: () => t("inspector.paper"),
      icon: "page",
      body: () => (
        <>
          <div class="insp-row">
            <Field label={t("inspector.size")}>
              <Select
                value={typeof page().paper === "string" ? (page().paper as string) : "A4"}
                options={["A4", "A3", "A5", "Letter", "Legal"].map((p) => [p, p] as [string, string])}
                onChange={set(["page", "paper"])}
              />
            </Field>
            <Field label={t("inspector.orientation")}>
              <Select
                value={(page().orientation as string) ?? "portrait"}
                options={[
                  ["portrait", t("inspector.portrait")],
                  ["landscape", t("inspector.landscape")],
                ]}
                onChange={(v) => set(["page", "orientation"])(v === "portrait" ? undefined : v)}
              />
            </Field>
          </div>
          <div class="insp-row four">
            <For each={["top", "bottom", "left", "right"] as const}>
              {(side) => (
                <Field label={t(`inspector.margin.${side}`)}>
                  <Num
                    value={mm(margins()[side], 20)}
                    step={0.5}
                    onCommit={(v) => set(["page", "margins", side])(v === undefined ? undefined : `${v}mm`)}
                  />
                </Field>
              )}
            </For>
          </div>
          <Field label={t("inspector.firstPageNumber")}>
            <Num
              value={(page().pageNumber as { start?: number } | undefined)?.start}
              placeholder="1"
              onCommit={set(["page", "pageNumber", "start"])}
            />
          </Field>
        </>
      ),
    },
    {
      id: "header",
      title: () => t("inspector.header"),
      icon: "header",
      body: () => (
        <>
          <button class="insp-button setup-first" onClick={() => onPage("header")}>
            {t("setup.editHeaderFooter")}
          </button>
          <HeaderFooterFields which="header" />
        </>
      ),
    },
    {
      id: "footer",
      title: () => t("inspector.footer"),
      icon: "footer",
      body: () => (
        <>
          <button class="insp-button setup-first" onClick={() => onPage("footer")}>
            {t("setup.editHeaderFooter")}
          </button>
          <HeaderFooterFields which="footer" />
        </>
      ),
    },
    {
      id: "backgrounds",
      title: () => t("inspector.backgrounds"),
      icon: "image",
      body: () => (
        <>
          <For each={backgrounds()}>
            {(b, i) => (
              <div class="insp-bg">
                <Show when={state.assets[b.src]}>
                  <img src={state.assets[b.src]} alt="" />
                </Show>
                <div class="insp-bg-fields">
                  <Field label={t("inspector.pages")} hint={t("inspector.pagesHint")}>
                    <Text
                      value={b.pages ?? "all"}
                      onCommit={(v) =>
                        updateDoc((d) => ((d.page!.backgrounds as Background[])[i()].pages = v || "all"))
                      }
                    />
                  </Field>
                  <Select
                    value={b.fit ?? "margins"}
                    options={[
                      ["margins", t("inspector.fitMargins")],
                      ["page", t("inspector.fillPage")],
                    ]}
                    onChange={(v) => updateDoc((d) => ((d.page!.backgrounds as Background[])[i()].fit = v))}
                  />
                  <button
                    class="insp-link"
                    onClick={() => updateDoc((d) => (d.page!.backgrounds as Background[]).splice(i(), 1))}
                  >
                    {t("inspector.remove")}
                  </button>
                </div>
              </div>
            )}
          </For>
          <button class="insp-button" onClick={() => addBackground().catch((e) => flash(String(e)))}>
            {t("inspector.addBackground")}
          </button>
        </>
      ),
    },
  ];
}

// ---------------------------------------------------------------------------
// The dialogs
// ---------------------------------------------------------------------------

export const [documentDialogOpen, setDocumentDialogOpen] = createSignal(false);
export const [pageDialogOpen, setPageDialogOpen] = createSignal(false);

export function openDocumentSettings() {
  commitEditing();
  setDocumentDialogOpen(true);
}

export function openPageSetup() {
  commitEditing();
  setPageDialogOpen(true);
}

/** Edits apply as they are made, so the only button is Close. */
function SetupDialog(props: { id: string; title: string; close: () => void; panes: Pane[] }) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !covered(el)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      props.close();
    }
  };
  onMount(() => window.addEventListener("keydown", onKey, true));
  onCleanup(() => window.removeEventListener("keydown", onKey, true));
  let el!: HTMLDivElement;
  useModal(() => el);
  return (
    <div class="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && props.close()}>
      <div class="settings with-panes" role="dialog" aria-modal="true" aria-labelledby={props.id} ref={el}>
        <header role="none">
          <h2 id={props.id}>{props.title}</h2>
          <button class="settings-close" onClick={props.close} aria-label={t("setup.close")}>
            <Icon name="close" />
          </button>
        </header>
        <Panes name={props.id} label={props.title} panes={props.panes} />
      </div>
    </div>
  );
}

export function DocumentDialog() {
  return (
    <Show when={documentDialogOpen()}>
      <SetupDialog
        id="document-title"
        title={t("setup.documentTitle")}
        close={() => setDocumentDialogOpen(false)}
        panes={documentPanes()}
      />
    </Show>
  );
}

export function PageSetupDialog() {
  const close = () => setPageDialogOpen(false);
  const onPage = (band: "header" | "footer") => {
    close();
    // once the dialog has given the page back
    setTimeout(() => editHeaderFooterInView(band));
  };
  return (
    <Show when={pageDialogOpen()}>
      <SetupDialog id="page-setup-title" title={t("setup.pageTitle")} close={close} panes={pagePanes(onPage)} />
    </Show>
  );
}
