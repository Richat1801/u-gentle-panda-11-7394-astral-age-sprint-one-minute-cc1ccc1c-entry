// main.ts — entrypoint for "Astral Age Sprint: One Minute of Star Magic".
//
// The judged artifact is keyframes.jpg: the sheet of 8 stills taken from
// video.mp4 with the kit's exact ffmpeg commands. This program (Node 22,
// standard library only) copies that sheet to /output/entry.png and prints
// the path, exactly as the kit requires. The video itself was rendered by
// generate-video.mjs in this same repository (procedural frames, ffmpeg
// encode, synthesized synth-pad audio).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sheet = path.join(here, 'keyframes.jpg');
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const out = path.join(outDir, 'entry.png');

fs.mkdirSync(outDir, { recursive: true });
// The gate refuses a sheet over 1 MiB; fail loudly here instead of handing
// in an entry that can never be judged.
const size = fs.statSync(sheet).size;
if (size > 1048576) {
  throw new Error(`keyframes.jpg is ${size} bytes, over the 1 MiB gate cap`);
}
fs.copyFileSync(sheet, out);
console.log(out);
