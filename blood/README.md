# Quire in Blood

The engineering notebook rewritten in [Blood](https://github.com/anomalyco/blood): a command line
(`quire-cli`) and a native app (`quire-app`). Linux x86_64.

## Requirements

- `blood` on `PATH` (tested with 0.0.19) and `lld` (`ld.lld` on `PATH`);
- for the app also: the headers of FreeType, HarfBuzz, Fontconfig, Wayland, XCB and xkbcommon,
  plus `clang` (reads those headers), `curl`, `unzip` and `sha256sum`, and a Vulkan driver to run it.

On Fedora:

    sudo dnf install lld clang freetype-devel harfbuzz-devel fontconfig-devel wayland-devel libxcb-devel libxkbcommon-devel

## Build

From a fresh clone, at the top of the repository:

    blood/build.sh          # command line and app
    blood/build.sh cli      # command line only (needs no headers and no download)

The programs are written to `blood/build/`. For the app the script downloads wgpu-native
v29.0.1.1 from its GitHub release into `blood/build/deps/`, and unpacks it only if its SHA-256 is
the one pinned in the script. To use an archive you already have:

    WGPU_ARCHIVE=~/Downloads/wgpu-linux-x86_64-release.zip blood/build.sh

The script writes only inside the repository (the `blood` compiler keeps its own caches) and never
uses sudo.

## Run

    blood/build/quire-cli eval docs/examples/projectile.quire
    blood/build/quire-cli                       # lists every command

    blood/build/quire-app [document] [--dark]
    blood/build/quire-app --headless-render shot.png --frames 2 [document]   # no window

`quire-app` needs no `LD_LIBRARY_PATH`: wgpu-native is linked in and the maths fonts are inside it.
The text fonts are in `build/fonts/`; to move the app, copy that folder along with it.

## Test

Run these in `blood/`, after `build.sh` (the app's tests link wgpu):

    blood check
    blood test                          # everything
    blood test doc/doc_tests.blood      # any *_tests.blood file
    blood lint doc

The app in a real window, on a private X server (needs Xvfb, python-xlib and ImageMagick), from
the top of the repository:

    python3 -I blood/e2e/run.py --app blood/build/quire-app       # every e2e file, one summary line
    python3 -I blood/e2e/drive.py --list
    python3 -I blood/e2e/drive.py --app blood/build/quire-app blank type-after-enter open-save

## What is ported

- the worksheet engine: units, matrices, programs, solvers, symbolics, design checks;
- the `.quire` format (folder and single file), and SMath `.sm` import;
- the command line: `eval` (also over a CSV of cases), `check`, `fmt --check`, `calc`, `import`,
  `export` (Word);
- the app: math, text, tables, plots and controls; menus, command palette, dialogs, side panels;
  autosave and recovery; PDF and Word export; file dialogs from the desktop portal (tested with
  a simulated one), with the app's own file browser when there is no portal.

On 3871 generated cases compared with the original engine, 3862 outputs were identical and 9
differed in the last printed digit.

Measured on 2026-12-22 on a private X server against Quire 0.14.0 (one run each, NVIDIA driver):

| | original | Blood |
|---|--:|--:|
| open the footing template | 2.29 s | 0.42 s |
| memory with it open (PSS) | 674 MB | 161 MB |
| open 2000 regions | over 60 s | 0.43 s |
| program size | 29.7 MB + WebKitGTK | 17.8 MB |

Calculation is about as fast as the original's on ordinary documents (0.8 to 1.4 times its time) and
far faster on large matrices (50 ms against 3.6 s for 200 x 200), where it uses more memory (37 MB
against 24 MB). The 72 compared screens differ from the original in 2.8% of the pixels on average,
4.9% at most, mostly in the edges of letters.

## What is missing or different

- `quire serve` is not ported.
- No self-update ("Check for Updates" says so), and no system print dialog: Print exports a PDF.
- No classic (linear) math editor: math is always edited in place, and the choice in Settings is off.
- A system font or a math face named in a document is stored but drawn in Quire Text and Quire Math.
- A table, code or picture inside a text is shown locked, as in the original: it can be selected,
  removed, cut and pasted, but not dragged.
- Screen readers get nothing: formulas have their spoken words, but the UI package's AT-SPI side is
  unfinished and off.
- Settings shown disabled: the classic math editor, tooltips, and the image resolution of PDFs.
- Pictures: PNG, JPEG, GIF, WebP (an animation's first frame) and SVG. In an SVG, embedded pictures,
  markers, filters, patterns, masks and text on a path are not drawn, and its text is in Quire Sans.
  `quire-pdf` on the command line leaves WebP and SVG out; the app's own exports have them.
- Word export draws plots at twice the screen size, not at 300 dpi.
- Saved templates cannot be renamed or deleted from the templates window.
- Notebook: Escape does not cancel a drag (letting go off the list does), and the tree does not
  scroll while dragging.
- A plot's error is written inside the plot, not below it.
- Text results are cut at 1 MB, and a document may hold 10 million matrix elements.
- Tested by hand-like scripts, nearly all on X11. In a private Wayland session: opening, typing with
  accents, saving, and copying and pasting text, formatted text, plots and pictures work. Not verified
  there: dropping files and the system's file dialogs. Input methods are not supported on Wayland.
- `parity/*.tsv` accounts for every case of the original's interface unit tests (`app/src/*.test.ts*`):
  the Blood test that asserts it, or what differs. Its browser tests (`app/e2e`) are not gone through.
- Saving through a symbolic link replaces the link with a file (the original does the same).
- Only Linux x86_64 is supported.
