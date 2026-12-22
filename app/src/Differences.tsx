// The differences between two states of a document (compare.ts), as a list to read: each line
// drawn as math, what it was, and its result before and after.
import { For, Show } from "solid-js";
import type { Comparison, Difference, Was } from "./compare";
import { t } from "./i18n";
import { mathml } from "./math";
import { layout, localized, revealRegion } from "./store";

const plain = (html: string) => new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";

/** A region that isn't math, in a few words. */
function words(w: Was): string {
  const r = w.region;
  const text = (w.html ? plain(w.html) : localized(r.text)).replace(/\s+/g, " ").trim();
  const kind = {
    text: "diff.text",
    table: "diff.table",
    plot2d: "diff.plot",
    plot3d: "diff.plot",
    image: "diff.image",
    solve: "diff.solve",
    choice: "diff.choice",
    area: "diff.area",
  } as const;
  if (r.kind === "text" && text) return text.length > 160 ? `${text.slice(0, 159)}…` : text;
  const said = t(kind[r.kind as keyof typeof kind] ?? "diff.other");
  const name = r.name ?? localized(r.caption?.text);
  return name ? `${said} ${name}` : said;
}

function Line(props: { w: Was }) {
  const math = () => {
    const v = props.w.view;
    return props.w.region.kind === "math" && v?.input ? mathml(v.input, null, v.units, v.constants) : null;
  };
  return (
    <Show when={math()} fallback={<span>{props.w.region.kind === "math" ? props.w.region.expr : words(props.w)}</span>}>
      <span class="diff-math" innerHTML={math()!} />
    </Show>
  );
}

const shown = (w: Was | undefined) =>
  w?.check !== undefined ? t(w.check ? "diff.passes" : "diff.fails") : (w?.result ?? null);

function Values(props: { d: Difference }) {
  const [was, now] = [shown(props.d.before), shown(props.d.after)];
  return (
    <Show when={was !== now && (was || now)}>
      <span class="diff-values">
        <Show when={props.d.before && props.d.after}>
          <span class="sr-only">{t("diff.was")}</span>
          <span class="diff-old">{was ?? "–"}</span>
          <span aria-hidden="true">→</span>
          <span class="sr-only">{t("diff.now")}</span>
        </Show>
        <span class="diff-new" classList={{ fail: props.d.after?.check === false }}>
          {now ?? was ?? "–"}
        </span>
      </span>
    </Show>
  );
}

/** `same`: what to say when nothing differs. `onShow` runs before a line is shown on the page. */
export function Differences(props: { comparison: Comparison; same: string; onShow?: () => void }) {
  const c = () => props.comparison;
  const body = (d: Difference) => (
    <>
      <span class={`diff-kind ${d.kind}`}>{t(`diff.${d.kind}`)}</span>
      <span class="diff-body">
        <Line w={(d.after ?? d.before)!} />
        <Show when={d.kind === "edited" && d.before}>
          <span class="diff-before">
            <span>{t("diff.was")}</span> <Line w={d.before!} />
          </span>
        </Show>
      </span>
      <Values d={d} />
    </>
  );
  return (
    <>
      <Show when={!c().changes.length && !c().settings && !c().moved}>
        <p class="diff-note">{props.same}</p>
      </Show>
      <ul class="diff-list">
        <For each={c().changes}>
          {(d) => (
            <li>
              <Show
                when={layout().byId.has(d.id) && d.kind !== "removed"}
                fallback={<div class="diff-row">{body(d)}</div>}
              >
                <button
                  class="diff-row"
                  onClick={() => {
                    props.onShow?.();
                    revealRegion(d.id);
                  }}
                >
                  {body(d)}
                </button>
              </Show>
            </li>
          )}
        </For>
      </ul>
      <Show when={c().settings}>
        <p class="diff-note">{t("diff.settings")}</p>
      </Show>
      <Show when={c().moved}>
        <p class="diff-note">{t("diff.moved", { count: c().moved })}</p>
      </Show>
    </>
  );
}
