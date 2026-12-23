#!/usr/bin/env bash
# Builds the `quire` command for the system this runs on and packs it for a release, into
# target/cli/: quire-cli_<version>_{windows_x64.zip,linux_x64.tar.gz,macos_universal.tar.gz}.
# The release workflow runs it on each system. On macOS both targets have to be installed:
#   rustup target add aarch64-apple-darwin x86_64-apple-darwin
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"/\1/p' Cargo.toml)
out=target/cli
rm -rf "$out"
mkdir -p "$out/quire"

build() { cargo build --release --locked -p quire-cli "$@"; }

exe=quire
case "$(uname -s)" in
  Darwin)
    name=macos_universal
    build --target aarch64-apple-darwin --target x86_64-apple-darwin
    lipo -create -output "$out/quire/quire" \
      target/aarch64-apple-darwin/release/quire target/x86_64-apple-darwin/release/quire
    ;;
  Linux)
    name=linux_x64
    build
    cp target/release/quire "$out/quire/"
    ;;
  MINGW* | MSYS*)
    name=windows_x64
    exe=quire.exe
    # with the C runtime inside: a new Windows doesn't have it
    RUSTFLAGS="-C target-feature=+crt-static" build
    cp target/release/quire.exe "$out/quire/"
    ;;
  *)
    echo "no package for $(uname -s)" >&2
    exit 1
    ;;
esac
cp LICENSE "$out/quire/"

# what is packed is what was tried
[ "$("$out/quire/$exe" --version | tr -d '\r')" = "quire $version" ]
[ "$("$out/quire/$exe" calc "2 m + 30 cm" --in mm | tr -d '\r')" = "2300 'mm" ]

cd "$out"
file="quire-cli_${version}_$name"
if [ "$name" = windows_x64 ]; then
  7z a -bso0 "$file.zip" quire
else
  tar -czf "$file.tar.gz" quire
fi
rm -r quire
ls -l
