#!/usr/bin/env bash
# Renders the loudhailer phrases (audio/phrases.json) and the fragments of the
# spoken warnings (audio/fragments.json) with espeak-ng to the camera's talk format: G.711 A-law, 8000 samples a second, mono, peak at -3 dB.
# Needs espeak-ng, ffmpeg and node; run by hand and commit the result. The
# generated audio is not covered by espeak-ng's licence (GPL-3) as a program.
set -euo pipefail
cd "$(dirname "$0")/.."
VOICE="${VOICE:-en-gb-x-rp}"
SPEED="${SPEED:-140}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Cut the silence off both ends of a fragment, so that joined ones flow.
TRIM='silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,'

render() { # id text out trim
  espeak-ng -v "$VOICE" -s "$SPEED" --stdout "$2" >"$tmp/$1.wav"
  [ "${4:-}" = trim ] && {
    ffmpeg -hide_banner -loglevel error -y -i "$tmp/$1.wav" -af "${TRIM%,}" "$tmp/$1.t.wav"
    mv "$tmp/$1.t.wav" "$tmp/$1.wav"
  }
  peak="$(ffmpeg -hide_banner -i "$tmp/$1.wav" -af volumedetect -f null - 2>&1 |
    sed -n 's/.*max_volume: \(-\?[0-9.]*\) dB.*/\1/p')"
  gain="$(node -e "console.log((-3 - Number('$peak')).toFixed(2))")"
  ffmpeg -hide_banner -loglevel error -y -i "$tmp/$1.wav" -af "volume=${gain}dB" \
    -ar 8000 -ac 1 -f alaw "$3"
}

for list in phrases fragments; do
  trim=""
  [ "$list" = fragments ] && trim=trim
  mkdir -p "audio/$list"
  node -e 'for (const p of require("./audio/'"$list"'.json")) console.log(p.id + "\t" + p.text)' |
    while IFS=$'\t' read -r id text; do
      render "$id" "$text" "audio/$list/$id.alaw" "$trim"
      echo "audio/$list/$id.alaw"
    done
done
