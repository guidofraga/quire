# 11 — Design system

The measures and rules of Quire's window: spacing, type, controls, colour, layout and motion. Apple's Human Interface Guidelines are the base; the other systems below fill in what Apple leaves open. Where two disagree, usability and accessibility decide, and then Apple.

It is about **the window** (toolbar, sidebar, Inspector, menus, dialogs), not **the page**. What is drawn on the page has sizes of its own that are part of the documents: a pixel changed there moves people's calculations. The page's typography is in `typography.ts`, and its grid is 9 px (`GRID` in `store.ts`).

The tokens are at the top of `app/src/styles.css`. `app/src/chrome.test.ts` fails when a rule of the window uses a space, type size, weight, corner or speed that is not one of them.

## 1. Principles

1. **The page comes first.** The window is quiet, takes little room, and can get out of the way.
2. **One obvious place for each thing.** A command is in one menu group; a setting is in one category.
3. **Show what is needed now.** The rest is one step away, behind a name that says what is there.
4. **Everything by keyboard, everything by name.** Every control is reached without a mouse, and says what it is to a screen reader.
5. **Familiar before clever.** A control looks and works as it does in the rest of the system.

## 2. Space

**One scale, in steps of 4 px.** There is no second scale, and no value between two steps.

| Token | px | Use |
|---|---|---|
| `--space-05` | 2 | The one half step: between rows of a list, segments of one control |
| `--space-1` | 4 | Between controls that belong together; inside a menu |
| `--space-2` | 8 | Between an icon and its label; inside a control |
| `--space-3` | 12 | Between fields; inside a panel |
| `--space-4` | 16 | Between groups; the edge of a dialog |
| `--space-6` | 24 | Between sections |
| `--space-8` | 32 | The largest inside a dialog |
| `--space-10`, `--space-12` | 40, 48 | Around what stands alone |

Things that belong together are closer to each other than to anything else. Try space before a line, and a line before a box.

*Why this scale:* Fluent, Atlassian and Obsidian build on 4 px, or on 8 px with halves; Carbon's scale is exactly the one above. All four contain every value here. Fluent's 6 and 10, Atlassian's 6 and 20 and Obsidian's 6 are left out: they are exceptions to their own grids, and mixing them in is how Quire came to use 15 different small spaces.

## 3. Type

The system's font (`--font-ui`), in five sizes. The sizes and the 16 px line are the text styles of macOS; line heights are rounded to the 4 px step.

| Token | Size / line | Use |
|---|---|---|
| `--text-caption` | 11 / 16 | Field labels, notes, counts |
| `--text-small` | 12 / 16 | Shortcuts, secondary lines |
| `--text-body` | 13 / 16 | Everything else; in paragraphs the line is 20 (`--line-prose`) |
| `--text-title` | 15 / 20 | The title of a pane |
| `--text-display` | 22 / 28 | The name on the Welcome screen |

- **Nothing under 11 px.** Apple's minimum on macOS is 10.
- **Weights:** 400 for text, 500 for the current item, 600 for headings and names. No 700, nothing lighter than 400.
- **Headings are sentences**, in the colour of text, 13 px and 600. No capitals: they read slower and take more room, in Portuguese and Spanish above all.
- Numbers that change in place use `tabular-nums`.

## 4. Controls

| Token | Pointer | Touch | Use |
|---|---|---|---|
| `--control-s` | 24 | 36 | Inside another control or a row: the ⋯ of a note, a colour, a tab |
| `--control-m` | 28 | 44 | Buttons, fields, menu items, rows |
| `--control-l` | 32 | 44 | A choice among a few: the categories of a dialog |
| `--bar` | 44 | 56 | The toolbar |

28 px is Apple's usual size for a macOS control and 44 its size for touch. **24 px is the least**, as WCAG 2.2 asks (2.5.8); Apple allows 20. A checkbox is drawn at 16 px, and its whole 24 px row is the target. Touch sizes come from `@media (pointer: coarse)` changing the tokens, so a new control has them without a rule of its own.

**Corners** follow size, and nest: what sits in a surface has the surface's corner less its padding.

| Token | px | Use |
|---|---|---|
| `--radius-xs` | 2 | Marks, highlights |
| `--radius-s` | 4 | Menu items (in an 8 px menu with 4 px of padding), small controls |
| `--radius-m` | 6 | Buttons, fields, rows |
| `--radius-l` | 8 | Menus, popovers, cards |
| `--radius-xl` | 12 | Dialogs |

- One filled button per view: Share in the toolbar, the main action in a dialog.
- A toolbar button has no border and no background until the pointer is on it.
- A value in a list that can be changed has a quiet ground and gets its border from the pointer or the focus: thirty bordered fields in a column would be all one sees.
- A field and a select have the same height and border (`--field-border`, 3:1 against the window).

## 5. Colour

- Colours come from tokens, each with a light and a dark value, and a stronger one for Increase Contrast when it carries meaning.
- Text reaches **4.5:1**; the edge of a control and an icon that means something reach **3:1**.
- Colour never says anything alone: a failing check has ✗ and a word, the current category is bold as well as blue.
- The accent means "this one" or "do this". It is not decoration.
- **The row Enter would take** has a neutral ground (`--row-active`) in every menu, list and picker, and keeps the colours of what is in it: a unit stays blue, a variable its colour. Forced colours and Increase Contrast give the row an edge as well.

**Three grounds**, from the back to the front, and no more:

| Token | Use |
|---|---|
| `--chrome` | The window: toolbar, panels, the categories of a dialog |
| `--raised` | What floats over it: menus, popovers, the format bar, dialogs. Always opaque: words behind a menu are noise |
| `--field` | Where one types |

What floats has one of three shadows: `--shadow-bar` for what stays over the page while one works, `--shadow-menu` for what a click opens, `--shadow-dialog` for what waits for an answer. A shadow says how far from the page something is; it isn't there to be seen.

## 6. Layout

The toolbar runs across the whole window. Under it are three areas: the sidebar (where you are going) with the strip of icons that chooses its panel, the page (what you are doing), the Inspector (about what is selected).

**The two panels are a pair.** Both start under the toolbar and end at the foot of the window, on the same surface, with a line towards the page. Both slide at the same speed. Each has one button, at its own edge of the toolbar, that stays in place and is lit while the panel is open. Opening or closing a panel moves the page and nothing in the toolbar.

**The strip of icons** (`Rail.tsx`) is 48 px wide, a shade darker than the panels so that it needs no line, and holds icons of 18 px in `--control-l` squares. The one lit is the panel that shows. A name comes beside an icon after a moment, and at once for the next ones. It is for places, not for actions: what a panel can do is in the panel's head. Settings, at its foot, is the one exception.

**Every panel starts alike**: a head of 48 px with its name, how many entries it has, and its actions at the right. Under it comes a search when the list is long, then the rows. The current row has a neutral ground in every panel, so that the accent is left for the strip.

**Two panels** share the sidebar, one above the other, with a 1 px line between them that can be dragged 4 px to either side of it. Both icons are lit. While an icon is dragged over the panels, the half where its own would open is outlined in the accent. There are never three: a third takes the place of the one above.

On a Mac the window's buttons are in the middle of the toolbar's height (`trafficLightPosition` in `tauri.conf.json`, where macOS keeps it when the title changes): a new `--bar` needs a new position there.

**The toolbar has three groups**, as Apple lays them out:

| Leading | Middle | Trailing |
|---|---|---|
| Sidebar, menu, the document's name | Math, Text, Insert | Errors, comments, checks · zoom, help · Share, Inspector |

**What gives way when there is less room.** The toolbar follows the width of the `main` container, which is all of the window; the page and the Inspector follow `beside`, which is what the sidebar leaves.

| Width | What changes |
|---|---|
| over 840 px | Everything, with names |
| 840 px or less | Math, Text and Insert keep their icons and lose their names |
| 640 px or less | Zoom and Help leave the toolbar (they have keys and a menu); Share is an icon; a note's name loses the sections before it. When `beside` is this narrow, the Inspector lies over the page instead of squeezing it |
| 480 px or less | Checks are a count |

Errors and failing checks never leave the toolbar, and the document's name is cut only when the buttons have already lost theirs. A dialog is at most 640 px wide, unless it compares things side by side, and at 640 px its categories move on top.

## 7. Patterns

**Dialogs of settings** use `Panes` (`Panes.tsx`): categories at the side, one at a time beside them. They open on the category used last, keep their size from one to the next, and apply a change as it is made. A dialog with more than about eight fields, or that would scroll, gets categories.

**Dialogs move.** A dialog is dragged by its header, to see the page behind it, and a double-click there puts it back (`movable` in `a11y.ts`, which `useModal` gives to every dialog). Its header can't leave the window. The palette and the pickers, which are a search field, stay where they are.

**Menus.** Groups of related commands, separated, the most used first. A menu longer than about fifteen rows gets a submenu for its most specialised group. A menu opens one submenu deep, no more. All the items of a group have an icon, or none; a ✓ and an icon share one column, so the labels line up. A command that asks for more ends in "…". Shortcuts are written once, as on a Mac (`"⌥⌘T"`), and `shortcutLabel` says them for the keyboard in use.

**The pointer chooses only when the hand moves it.** A list that opens or scrolls under a resting mouse doesn't take the row there: Enter would put in something nobody pointed at. A row follows `onPointerMove` together with `pointerMoved()` (`a11y.ts`), never `onMouseEnter`.

**What one opens for editing stays where it is.** Marks and tools that editing adds hang outside: a table's bar, column letters and row numbers are around it, and its cells don't move.

**Colours to choose from** are round dots, everywhere; the one in use has a ring of the accent.

**The format bar** is one surface: its buttons and lists have no boxes of their own, and a short line stands between groups.

**The right-click menu** follows the same rules, and what it inserts comes from the same list as the toolbar's Insert menu (`insertItems` in `actions.ts`), so that one can't change without the other.

**Focus mode** (⌥⌘\\) leaves only the page. Errors still show, and so does the way out. A command about something hidden ends it.

**The palette** (⌘K) has every command. The toolbar and menus don't need to.

**Empty states** say what goes there and offer the way to put it there.

## 8. Motion

`--fast` (120 ms) for a change of state, `--slow` (200 ms) for something that comes or goes, eased with `--ease-out`. Motion shows where a thing comes from and never delays work. With Reduce Motion there is none.

## 9. Accessibility

[04-guidelines.md](04-guidelines.md#4-accessibility) has the rules for code. Before a change to the window is done:

- it works with Tab, the arrows, Enter and Esc, and the focus is always visible;
- `npm run e2e` passes axe on it, in light and in dark;
- it holds at 460 px, and with the text of the longest language;
- it holds with Increase Contrast, with Reduce Motion and in forced colours.

## 10. Where each rule comes from

| Source | What Quire takes |
|---|---|
| [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/): [layout](https://developer.apple.com/design/human-interface-guidelines/layout), [typography](https://developer.apple.com/design/human-interface-guidelines/typography), [accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility), [toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars), [menus](https://developer.apple.com/design/human-interface-guidelines/menus), [settings](https://developer.apple.com/design/human-interface-guidelines/settings) | The base: type styles, control sizes, contrast, the toolbar's three groups, short grouped menus, settings in panes that reopen where they were, every toolbar command in the menu bar too |
| [Carbon](https://carbondesignsystem.com/elements/spacing/overview/) | The spacing scale; productive type with fixed sizes; quick, quiet motion for work |
| [Fluent 2](https://fluent2.microsoft.design/layout) | The 4 px base; closeness as the way to group; corners that grow with the surface (4, 8, 12) |
| [Atlassian](https://atlassian.design/foundations/spacing) | Small steps inside components and large ones between them; corners by role ([radius](https://atlassian.design/foundations/radius)): 6 for controls, 8 for menus, 12 for dialogs |
| [Obsidian](https://docs.obsidian.md/Reference/CSS+variables/Foundations/Spacing) | One set of tokens on a 4 px grid that the whole window keeps to; interface type apart from the document's |
| [Linear](https://linear.app/now/how-we-redesigned-the-linear-ui) | Navigation that is dense and quiet, with labels, icons and buttons on the same lines |
| [Notion](https://www.notion.com/help/sidebar) | A sidebar that hides with one key, and row actions that show on hover (and on focus) |
| Arc and [Dia](https://browsercompany.substack.com/p/the-strategy-behind-dias-design) | A window that leaves the content alone; one obvious way to do each thing, and few novelties |

**Where Quire departs from Apple:** the smallest target is 24 px and not 20, the smallest letter 11 px and not 10. Atlassian lays out by the width of the window; Quire by what the page has left.
