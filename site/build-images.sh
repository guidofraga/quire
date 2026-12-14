#!/bin/sh
# Turn the app screenshots in shots/ (from `npm run screenshots -- site.spec.ts` in app/) into the
# page's pictures: webp at two widths, light and dark. shots/ itself is not committed.
set -e
cd "$(dirname "$0")"
for f in shots/*.png; do
  name=$(basename "$f" .png)
  cwebp -quiet -q 82 -resize 1200 0 "$f" -o "img/$name.webp"
  cwebp -quiet -q 80 -resize 700 0 "$f" -o "img/$name-700.webp"
done
