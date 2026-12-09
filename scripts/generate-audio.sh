#!/usr/bin/env bash
# Renders the loudhailer phrases (audio/phrases.json) with espeak-ng to the
# camera's talk format: G.711 A-law, 8000 samples a second, mono, peak at -3 dB.
# Needs espeak-ng, ffmpeg and node; run by hand and commit the result. The
# generated audio is not covered by espeak-ng's licence (GPL-3) as a program.
set -euo pipefail
cd "$(dirname "$0")/.."
VOICE="${VOICE:-en-gb-x-rp}"
SPEED="${SPEED:-140}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

render() { # id text
  espeak-ng -v "$VOICE" -s "$SPEED" --stdout "$2" >"$tmp/$1.wav"
  peak="$(ffmpeg -hide_banner -i "$tmp/$1.wav" -af volumedetect -f null - 2>&1 |
    sed -n 's/.*max_volume: \(-\?[0-9.]*\) dB.*/\1/p')"
  gain="$(node -e "console.log((-3 - Number('$peak')).toFixed(2))")"
  ffmpeg -hide_banner -loglevel error -y -i "$tmp/$1.wav" -af "volume=${gain}dB" \
    -ar 8000 -ac 1 -f alaw "$3"
}

node -e 'for (const p of require("./audio/phrases.json")) console.log(p.id + "\t" + p.text)' |
  while IFS=$'\t' read -r id text; do
    render "$id" "$text" "audio/phrases/$id.alaw"
    echo "audio/phrases/$id.alaw"
  done
