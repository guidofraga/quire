#!/bin/sh
# The pictures of the README (docs/images) and of the page (site/img), from screenshots of the
# real app. In app/, run `npm run screenshots`, which writes site/shots, then this.
set -e
cd "$(dirname "$0")"
for f in shots/*.png; do
  name=$(basename "$f" .png)
  case $name in
    # only for docs/features.md and the notes of a release
    panels*|shortcuts*|typing*) ;;
    readme-social*) sips -s format jpeg -s formatOptions 88 -Z 1200 "$f" --out img/social.jpg >/dev/null ;;
    readme-report*)
      cwebp -quiet -q 86 -resize 1800 0 "$f" -o "../docs/images/${name#readme-}.webp"
      cwebp -quiet -q 86 -resize 1800 0 "$f" -o "img/${name#readme-}.webp"
      cwebp -quiet -q 82 -resize 900 0 "$f" -o "img/${name#readme-}-900.webp"
      ;;
    readme-hero*) cwebp -quiet -q 86 -resize 1800 0 "$f" -o "../docs/images/${name#readme-}.webp" ;;
    readme-*) cwebp -quiet -q 84 -resize 1200 0 "$f" -o "../docs/images/${name#readme-}.webp" ;;
    hero*)
      cwebp -quiet -q 84 -resize 2000 0 "$f" -o "img/$name.webp"
      cwebp -quiet -q 82 -resize 900 0 "$f" -o "img/$name-900.webp"
      ;;
    *)
      cwebp -quiet -q 84 -resize 1400 0 "$f" -o "img/$name.webp"
      cwebp -quiet -q 82 -resize 700 0 "$f" -o "img/$name-700.webp"
      ;;
  esac
done
