# Quire in Blood

The engineering notebook rewritten in [Blood](https://github.com/anomalyco/blood): a command line
(`quire-cli`) and a native app (`quire-app`). Linux x86_64.

## Requirements

- `blood` on `PATH` (tested with 0.0.19) and `lld` (`ld.lld`);
- for the app also: the headers of FreeType, HarfBuzz, Fontconfig, Wayland, XCB and xkbcommon,
  plus `curl`, `unzip` and `sha256sum`.

On Fedora:

    sudo dnf install lld freetype-devel harfbuzz-devel fontconfig-devel wayland-devel libxcb-devel libxkbcommon-devel

## Build

From a fresh clone:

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

    blood/build/quire-app [document] [--dark] [--no-outline]
    blood/build/quire-app --headless-render shot.png --frames 2   # draws to a file, no window

Keep `libwgpu_native.so` beside `quire-app` (the script puts it there), and `app/math_fonts`
where it is: the app looks for the fonts relative to itself.

## Develop

Run these in `blood/`:

    blood check
    blood test doc/doc_tests.blood      # any *_tests.blood file
    blood lint doc
