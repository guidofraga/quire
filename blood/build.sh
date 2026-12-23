#!/usr/bin/env bash
# Builds Quire's command line and app into blood/build/ (Linux x86_64).
# usage: blood/build.sh [cli|app|all]     (default: all)
# Writes only inside the repository and never uses sudo.
# WGPU_ARCHIVE=/path/to/wgpu-linux-x86_64-release.zip uses an archive you already have instead of
# downloading it; it is checked against the same SHA-256.
set -euo pipefail

WGPU_VERSION=v29.0.1.1
WGPU_FILE=wgpu-linux-x86_64-release.zip
WGPU_URL=https://github.com/gfx-rs/wgpu-native/releases/download/$WGPU_VERSION/$WGPU_FILE
WGPU_SHA256=95a4d90c071005a98d03eab348beaa6b07e16eb00d1dcdb9f8348f75eb97ec5a

die() { printf 'build.sh: %s\n' "$*" >&2; exit 1; }

what=${1:-all}
case $what in cli | app | all) ;; *) die "usage: build.sh [cli|app|all]" ;; esac

here=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
[[ $(uname -s)-$(uname -m) == Linux-x86_64 ]] || die "this script builds on Linux x86_64 only"

command -v blood >/dev/null || die "blood is not on PATH. Install it from https://github.com/anomalyco/blood and add ~/.blood/bin to PATH."
command -v ld.lld >/dev/null || die "lld (ld.lld) is not on PATH. Install the 'lld' package of your distribution."
ld.lld --version >/dev/null 2>&1 || die "ld.lld is on PATH but does not run (a missing shared library? check LD_LIBRARY_PATH)."

# has_header NAME [compiler flags...]
has_header() {
    local header=$1
    shift
    printf '#include <%s>\n' "$header" | "$cc" -E -x c "$@" - >/dev/null 2>&1
}

if [[ $what != cli ]]; then
    cc=$(command -v clang || command -v cc) || die "no C compiler (clang) on PATH."
    ft=(-I/usr/include/freetype2 -I/usr/include/harfbuzz -I/usr/local/include)
    has_header ft2build.h "${ft[@]}" || die "FreeType headers are missing (ft2build.h). Install freetype-devel (Fedora) or libfreetype-dev (Debian)."
    # without these the app still links, but has no text or no window
    has_header hb-ft.h "${ft[@]}" || die "HarfBuzz headers are missing (hb-ft.h). Install harfbuzz-devel or libharfbuzz-dev."
    has_header fontconfig/fontconfig.h || die "Fontconfig headers are missing. Install fontconfig-devel or libfontconfig-dev."
    has_header wayland-client.h || die "Wayland headers are missing. Install wayland-devel or libwayland-dev."
    has_header xcb/xcb.h || die "XCB headers are missing. Install libxcb-devel or libxcb1-dev."
    has_header xkbcommon/xkbcommon.h || die "xkbcommon headers are missing. Install libxkbcommon-devel or libxkbcommon-dev."
fi

build=$here/build
mkdir -p "$build/tmp"
export TMPDIR=$build/tmp

if [[ $what != cli ]]; then
    command -v sha256sum >/dev/null || die "sha256sum is missing."
    command -v unzip >/dev/null || die "unzip is missing."
    deps=$build/deps
    archive=$deps/$WGPU_VERSION-$WGPU_FILE
    mkdir -p "$deps"
    if [[ ! -f $archive ]]; then
        if [[ -n ${WGPU_ARCHIVE:-} ]]; then
            cp -- "$WGPU_ARCHIVE" "$archive.part"
        else
            command -v curl >/dev/null || die "curl is missing (or set WGPU_ARCHIVE to a downloaded $WGPU_FILE)."
            echo "downloading wgpu-native $WGPU_VERSION"
            curl -fL --proto '=https' --proto-redir '=https' -o "$archive.part" "$WGPU_URL" ||
                die "could not download $WGPU_URL"
        fi
        mv -- "$archive.part" "$archive"
    fi
    if ! echo "$WGPU_SHA256  $archive" | sha256sum --check --status; then
        rm -f -- "$archive"
        die "the SHA-256 of $WGPU_FILE is not the pinned one; the file was removed and nothing was unpacked."
    fi
    wgpu=$deps/wgpu-native
    rm -rf -- "$wgpu"
    mkdir "$wgpu"
    unzip -q "$archive" -d "$wgpu"
    export C_INCLUDE_PATH=$wgpu/include${C_INCLUDE_PATH:+:$C_INCLUDE_PATH}
    export LIBRARY_PATH=$wgpu/lib${LIBRARY_PATH:+:$LIBRARY_PATH}
    # Linked statically: `blood test` runs test binaries in a clean environment, where a shared
    # library would have to be installed system-wide. Only the archive may be in this folder, or
    # the linker prefers the shared one.
    mkdir -p "$here/vendor/ui/linux/lib"
    rm -f -- "$here/vendor/ui/linux/lib/libwgpu_native.so" "$build/libwgpu_native.so"
    cp -- "$wgpu/lib/libwgpu_native.a" "$here/vendor/ui/linux/lib/"
fi

cd "$here"
if [[ $what != app ]]; then
    blood build quire.cli.main --release -o build/quire-cli
    echo "built $build/quire-cli"
fi
if [[ $what != cli ]]; then
    blood build quire.app.main --release -o build/quire-app
    # the text fonts travel with the program: build/ can be copied anywhere as it is
    mkdir -p build/fonts
    cp -- app/fonts/*.woff app/fonts/OFL.txt build/fonts/
    echo "built $build/quire-app"
fi
