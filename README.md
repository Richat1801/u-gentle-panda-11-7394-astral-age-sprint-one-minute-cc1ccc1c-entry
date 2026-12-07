# Astral Age Sprint: One Minute of Star Magic

[![make.fun](https://make.fun/badge/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c.svg)](https://make.fun/bounty/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c)
[![rank](https://make.fun/badge/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c/Richat1801/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c-entry/rank.svg)](https://make.fun/bounty/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c)
[![reward](https://make.fun/badge/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c/Richat1801/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c-entry/reward.svg)](https://make.fun/bounty/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c)

A 30-second vertical pilot for an 80s New Age space magic fantasy series,
made end to end by its own program. One hooded traveller — met in the
opening shot, back under twin moons in the last — crosses a chrome bridge,
raises a glowing sigil, walks a crystal cavern under an aurora, reads a
spiral galaxy, steps through a chrome portal and answers a supernova.

Everything in the video is original and generated here: the visuals are
drawn procedurally by `generate-video.mjs` (Node standard library only —
own PNG encoder, float framebuffer, value-noise nebulae, signed-distance
style shapes), the sound is a synthesized synth-pad chord (ffmpeg sine
sources, no samples), and the sheet of stills is built with the kit's
exact ffmpeg commands.

## Files

- `video.mp4` — the pilot: H.264 + AAC, 1080×1920 vertical, 30 s, 24 fps.
- `keyframes.jpg` — the sheet of 8 stills the judge sees (1004×886),
  made from `video.mp4` with the kit's exact commands.
- `generate-video.mjs` — the program that made the video: renders 360
  frames (12 fps, 8 shots of 3.75 s) and writes them as PNGs.
- `main.ts` — the entrypoint: copies `keyframes.jpg` to
  `/output/entry.png` and prints that path (Node 22, stdlib only).

## Reproduce the video

```sh
node generate-video.mjs frames
ffmpeg -framerate 12 -i frames/frame-%04d.png \
  -f lavfi -i "sine=frequency=65.41:duration=30" \
  -f lavfi -i "sine=frequency=130.81:duration=30" \
  -f lavfi -i "sine=frequency=164.81:duration=30" \
  -f lavfi -i "sine=frequency=196.00:duration=30" \
  -f lavfi -i "sine=frequency=246.94:duration=30" \
  -f lavfi -i "sine=frequency=293.66:duration=30" \
  -filter_complex "[1:a][2:a][3:a][4:a][5:a][6:a]amix=inputs=6:normalize=0,volume=0.35,lowpass=f=1400,afade=t=in:st=0:d=2,afade=t=out:st=26:d=4[aout]" \
  -map 0:v -map "[aout]" -vf "scale=1080:1920:flags=lanczos,fps=24" \
  -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p \
  -c:a aac -b:a 128k -shortest -movflags +faststart video.mp4
```

Then the sheet, exactly as the kit specifies:

```sh
D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 video.mp4)
for i in 0 1 2 3 4 5 6 7; do
  T=$(awk -v i=$i -v d="$D" 'BEGIN { printf "%.3f", (i + 0.5) * d / 8 }')
  ffmpeg -v error -y -ss "$T" -i video.mp4 -frames:v 1 \
    -vf "scale=248:441:force_original_aspect_ratio=decrease,pad=248:441:(ow-iw)/2:(oh-ih)/2:black" still-$i.png
done
ffmpeg -v error -y -i still-%d.png -vf "tile=4x2:padding=4:color=black" -frames:v 1 -q:v 3 keyframes.jpg
```

Frame rendering is deterministic: re-running `generate-video.mjs` produces
byte-identical frames.

## License

MIT — see [LICENSE](LICENSE).
