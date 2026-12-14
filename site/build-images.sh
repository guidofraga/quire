#!/bin/sh
# The page's pictures, from screenshots of the real app. In app/, run `npm run screenshots`
# (the README's tour in docs/images, and site.spec.ts's close-ups in site/shots), then this.
set -e
cd "$(dirname "$0")"
for f in shots/*.png; do
  name=$(basename "$f" .png)
  cwebp -quiet -q 82 -resize 1200 0 "$f" -o "img/$name.webp"
  cwebp -quiet -q 80 -resize 700 0 "$f" -o "img/$name-700.webp"
done
# the big window under the hero is the README's first picture
for name in hero hero-dark; do
  cwebp -quiet -q 82 -resize 1600 0 "../docs/images/$name.png" -o "img/$name.webp"
  cwebp -quiet -q 82 -resize 900 0 "../docs/images/$name.png" -o "img/$name-900.webp"
done
