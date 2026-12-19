// Vitest: the tests read every language's catalogs, which the app fetches only when they are used.
import { loadAllLanguages } from "./i18n";

await loadAllLanguages();
