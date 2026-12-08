#!/usr/bin/env bash
set -euo pipefail

SRC=node_modules/@fontsource-variable/reem-kufi/files
OUT=public/fonts/faz3a-wordmark.woff2
FT=(uvx --quiet --from "fonttools[woff]==4.69.1")
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

for part in arabic latin; do
  "${FT[@]}" fonttools varLib.instancer "$SRC/reem-kufi-$part-wght-normal.woff2" \
    wght=600 --static -q -o "$TMP/$part.ttf"
done
"${FT[@]}" pyftsubset "$TMP/arabic.ttf" --text="فزعة" --layout-features='*' --output-file="$TMP/ar.ttf"
"${FT[@]}" pyftsubset "$TMP/latin.ttf" --text="Faz3a " --layout-features='*' --output-file="$TMP/la.ttf"
"${FT[@]}" pyftmerge "$TMP/ar.ttf" "$TMP/la.ttf" --output-file="$TMP/wordmark.ttf"
"${FT[@]}" fonttools ttLib.woff2 compress "$TMP/wordmark.ttf" -o "$OUT"
echo "wrote $OUT ($(wc -c < "$OUT") bytes)"
