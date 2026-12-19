// Which languages' words have arrived. Only English is in the app's first download; another
// language's catalogs (the interface's, the engine's messages, the unit names) are fetched when it
// is the one in use, or all of them when Settings lists the languages. Kept in its own module so
// the catalogs' readers can follow it without importing each other.
import { createSignal } from "solid-js";

const [version, setVersion] = createSignal(0);

/** Read by whatever uses a catalog, so it runs again when one arrives. */
export const catalogsVersion = version;
export const catalogsArrived = () => setVersion((v) => v + 1);
