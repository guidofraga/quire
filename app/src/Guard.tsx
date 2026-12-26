// What can't be drawn says so in its place, and the rest of the window goes on: a file may hold
// something no version wrote, and one part that fails must not take the whole page with it.
import { createEffect, ErrorBoundary, type JSX, on } from "solid-js";
import { t } from "./i18n";
import { state } from "./store";

function Failed(props: { again: () => void }) {
  // the next change (undo, an edit, another document) may be what mends it
  createEffect(on(() => state.rev, props.again, { defer: true }));
  return (
    <div class="placeholder-box draw-failed" role="alert">
      {t("region.failed")}
    </div>
  );
}

export function Guard(props: { children: JSX.Element }) {
  return (
    <ErrorBoundary
      fallback={(error, reset) => {
        console.error(error);
        return <Failed again={reset} />;
      }}
    >
      {props.children}
    </ErrorBoundary>
  );
}
