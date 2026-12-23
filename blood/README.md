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
  autosave and recovery; PDF and Word export; file dialogs from the desktop portal (not tested
  here), with the app's own file browser when there is no portal.

On 3871 generated cases compared with the original engine, 3862 outputs were identical and 9
differed in the last printed digit.

Measured on a private X server against the original app, the Blood app showed large documents far
sooner and used about a third of the memory.

## What is missing or different

- `quire serve` and shareable web links are not ported; export a file instead.
- No self-update ("Check for Updates" says so).
- There is no system print dialog: Print opens "Export as PDF".
- Word export leaves plots as framed placeholders.
- "Copy Image" does not work: the clipboard carries text only.
- Copied regions can be pasted as regions only inside the same running Quire; other programs get
  plain text.
- Web links show their address instead of opening it.
- Page Guides on/off is not remembered between sessions.
- Saved templates can be opened but not renamed or deleted from the templates window.
- Dropping files on the window is not supported.
- Input methods (IME) and screen readers have not been verified.
- Changes made to the open file by another program are noticed by polling, not at once.
- The screens are close to the original's but not identical to the pixel.
- Saving through a symbolic link replaces the link with a file (the original does the same).
- Only Linux x86_64 is supported.
