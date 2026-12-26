// A template's first page in miniature, for the Welcome screen and the templates dialog.
import { createResource, For } from "solid-js";
import type { TemplateInfo } from "./api";
import { openTemplate, templateLang } from "./openTemplate";
import { type Shape, thumbnail, type Thumbnail } from "./thumbnail";

/** First pages of the templates, drawn once per session (a template rarely changes meanwhile). */
const thumbs = new Map<string, Promise<Thumbnail | null>>();

/**
 * The miniatures are drawn one at a time, with a pause between, not all at once: each one opens its
 * template and works its first page out, and doing them together held the page's thread for
 * seconds, so a template opened meanwhile waited for its first report. `cancelThumbs` drops the
 * ones not yet started (when a document opens, or the Welcome screen goes), which draw again if
 * the screen is shown again.
 */
const queue: { key: string; start: () => void; drop: () => void }[] = [];
let drawing = false;
const PAUSE_MS = 60;

function pump() {
  if (drawing) return;
  const next = queue.shift();
  if (!next) return;
  drawing = true;
  setTimeout(() => {
    next.start();
  }, PAUSE_MS);
}

/** Forget the miniatures still waiting; the one being drawn finishes. */
export function cancelThumbs() {
  for (const job of queue.splice(0)) job.drop();
}

const thumbOf = (t: TemplateInfo) => {
  const key = `${t.id}\n${t.name}\n${templateLang()}`;
  const known = thumbs.get(key);
  if (known) return known;
  const made = new Promise<Thumbnail | null>((resolve) => {
    const done = () => {
      drawing = false;
      pump();
    };
    queue.push({
      key,
      start: () =>
        void openTemplate(t)
          .then(
            ({ doc }) => thumbnail(doc),
            () => null,
          )
          .then(resolve)
          .finally(done),
      drop: () => {
        thumbs.delete(key);
        resolve(null);
      },
    });
    pump();
  });
  thumbs.set(key, made);
  return made;
};

/** One shape of a miniature page; the page is paper-white in either theme, as on the canvas. */
function ThumbShape(props: { s: Shape }) {
  const s = props.s;
  if (s.kind === "rule") return <line class="t-rule" x1={s.x} y1={s.y} x2={s.x + s.w} y2={s.y} />;
  if (s.kind === "curve") {
    const d = `M${s.x} ${s.y + s.h * 0.8}C${s.x + s.w * 0.3} ${s.y - s.h * 0.2} ${s.x + s.w * 0.55} ${s.y + s.h * 1.1} ${s.x + s.w} ${s.y + s.h * 0.15}`;
    return <path class="t-curve" d={d} />;
  }
  return (
    <rect
      class={`t-${s.kind}`}
      x={s.x}
      y={s.y}
      width={s.w}
      height={s.h}
      rx={s.kind === "box" || s.kind === "fill" ? 0 : s.h / 2}
    />
  );
}

/** A template's first page in miniature; a plain sheet until it is drawn. */
export function TemplateThumb(props: { t: TemplateInfo; width?: number }) {
  const [thumb] = createResource(() => props.t, thumbOf);
  // A4 until the document says otherwise, so the row doesn't change height
  const w = () => thumb()?.width ?? 794;
  const h = () => thumb()?.height ?? 1123;
  return (
    <svg
      class="welcome-thumb"
      viewBox={`0 0 ${w()} ${h()}`}
      width={props.width ?? 40}
      height={Math.round(((props.width ?? 40) * h()) / w())}
      aria-hidden="true"
    >
      <rect class="t-paper" x="0" y="0" width={w()} height={h()} />
      <For each={thumb()?.shapes ?? []}>{(s) => <ThumbShape s={s} />}</For>
    </svg>
  );
}
