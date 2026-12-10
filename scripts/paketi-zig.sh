#!/bin/zsh
# Vodeni žig DRESIFY na fotke poklon paketa: scripts/paketi-zig.sh <mapa s ČISTIM .jpg originalima> <radna mapa>
# Jače preko proizvoda, jedva vidljivo na praznoj pozadini. Izlaz: public/paketi/<set>[-s-dresom].webp
# Originali bez žiga: ~/Downloads/dresify-paketi (ne idu na stranicu).
set -e
SRC=$1
WORK=$2
OUT=${0:a:h:h}/public/paketi
FONT=/Users/igor/Documents/DRESIFY/marketing/bozic5/blender/assets/BebasNeue-Regular.ttf
mkdir -p "$WORK"

TILES=()
for r in {0..15}; do
  for c in {0..7}; do
    x=$((c * 350 + (r % 2) * 175))
    y=$((r * 165 + 90))
    TILES+=(-fill "rgba(0,0,0,0.30)" -annotate "+$((x + 2))+$((y + 2))" DRESIFY)
    TILES+=(-fill "rgba(255,255,255,0.34)" -annotate "+$x+$y" DRESIFY)
  done
done
magick -size 2600x2600 xc:none -font "$FONT" -pointsize 78 -kerning 8 "${TILES[@]}" \
  -background none -rotate -24 -gravity center -extent 1920x1280 "$WORK/sloj.png"

for f in "$SRC"/*-bez-dresa.jpg "$SRC"/*-s-kompletom.jpg; do
  name=${f:t:r}
  name=${name/-bez-dresa/}
  name=${name/-s-kompletom/-s-dresom}
  # maska proizvoda = razlika od tamne pozadine, zatvorene rupe, meki rub
  magick "$f" \( +clone -fill '#262626' -colorize 100 \) -compose difference -composite -colorspace gray \
    -threshold 7% -morphology Close Disk:14 -morphology Open Disk:5 -blur 0x5 +level 22%,100% "$WORK/maska.png"
  magick "$WORK/sloj.png" \( +clone -alpha extract "$WORK/maska.png" -compose multiply -composite \) \
    -compose CopyOpacity -composite "$WORK/zig.png"
  magick "$f" "$WORK/zig.png" -compose over -composite -quality 84 -define webp:method=6 "$OUT/$name.webp"
  echo "$name"
done
