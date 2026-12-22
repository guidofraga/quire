// What to do on an empty document, beside the insertion point; gone with the first thing typed.
import { Show } from "solid-js";
import { t } from "./i18n";
import { phone } from "./phone";
import { layout, runAppCommand, state } from "./store";
import { welcomeOpen } from "./Welcome";

/** Room the hint takes to the right of the insertion point. */
const WIDTH = 340;

export function BlankHint(props: { at: [number, number] }) {
  const shown = () => {
    const l = layout();
    const right = l.pageView ? l.geom.margins.left + l.geom.contentW : Infinity;
    return (
      !state.doc.regions.length &&
      !state.editing &&
      !state.hfEditing &&
      !state.printing &&
      !phone() &&
      !welcomeOpen() &&
      props.at[0] + WIDTH <= right
    );
  };
  // a click here is not a click on the page, and leaves the keyboard where it is
  const button = (command: string, label: string) => (
    <button
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => runAppCommand(command)}
    >
      {label}
    </button>
  );
  return (
    <Show when={shown()}>
      <div class="blank-hint" style={{ left: `${props.at[0] + 16}px`, top: `${props.at[1]}px` }}>
        <p>
          {t("blank.formula")} <span class="blank-example">q := 12 kN/m</span>
        </p>
        <p class="blank-more">
          {t("blank.text")} · {button("new_from_template", t("blank.template"))} · {button("open", t("blank.open"))}
        </p>
      </div>
    </Show>
  );
}
