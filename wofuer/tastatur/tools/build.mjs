// Builds compositions/captions.html, the TIMING block in compositions/world.html and
// the sound cues in index.html from script.json. When assets/voice/words.json exists
// (word timings of the real voiceover), those timings replace the estimates.
//
//   node tools/build.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = JSON.parse(readFileSync(join(root, "script.json"), "utf8"));
const wordsPath = join(root, "assets/voice/words.json");
const tokenize = (text) => text.split(/\s+/).filter((w) => w && w !== "–");

let words = [];
const lineTimes = {};
if (existsSync(wordsPath)) {
  const real = JSON.parse(readFileSync(wordsPath, "utf8"));
  let i = 0;
  for (const line of script.lines) {
    const lw = tokenize(line.text).map((tok) => {
      const w = real.words[i++];
      if (!w) throw new Error(`words.json ran out at "${tok}"`);
      return { text: tok, start: w.start, end: w.end, line: line.id };
    });
    lineTimes[line.id] = { start: lw[0].start, end: lw[lw.length - 1].end };
    words.push(...lw);
  }
} else {
  for (const line of script.lines) {
    const toks = tokenize(line.text);
    const weights = toks.map((t) => t.replace(/[^\p{L}\p{N}]/gu, "").length + 2);
    const total = weights.reduce((a, b) => a + b, 0);
    let t = line.start;
    const span = line.end - line.start;
    toks.forEach((tok, k) => {
      const d = (weights[k] / total) * span;
      words.push({
        text: tok,
        start: +t.toFixed(3),
        end: +(t + d * 0.92).toFixed(3),
        line: line.id,
      });
      t += d;
    });
    lineTimes[line.id] = { start: line.start, end: line.end };
  }
}

const clean = (s) => s.replace(/[^\p{L}\p{N}-]/gu, "");
const marks = {};
for (const m of script.marks) {
  const w = words.find((x) => x.line === m.line && clean(x.text) === m.word);
  if (!w) throw new Error(`mark ${m.name}: word "${m.word}" not found in ${m.line}`);
  marks[m.name] = +w.start.toFixed(3);
}

// ---- caption groups: up to 3 words, break on punctuation or pauses
const groups = [];
let cur = [];
words.forEach((w, k) => {
  cur.push(w);
  const next = words[k + 1];
  const punct = /[.,:?!;]$/.test(w.text);
  const pause = next ? next.start - w.end >= 0.15 : true;
  const newLine = next ? next.line !== w.line : true;
  if (
    newLine ||
    cur.length >= 3 ||
    (cur.length >= 2 && (punct || pause)) ||
    /[.?!:]$/.test(w.text)
  ) {
    groups.push(cur);
    cur = [];
  }
});
if (cur.length) groups.push(cur);

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const total = script.duration;
const groupHtml = groups
  .map((g, i) => {
    const start = Math.max(0.1, g[0].start - 0.08);
    const nextStart = groups[i + 1] ? groups[i + 1][0].start - 0.08 : total;
    const end = Math.min(nextStart, g[g.length - 1].end + 0.35, total);
    const spans = g
      .map(
        (w, j) => `<span class="w" id="cap-w${i}-${j}" data-t="${w.start}">${esc(w.text)}</span>`,
      )
      .join(" ");
    return `    <div id="cap-g${i}" class="clip cap" data-start="${start.toFixed(2)}" data-duration="${(end - start).toFixed(2)}" data-track-index="1"><span class="cap-inner">${spans}</span></div>`;
  })
  .join("\n");

const captions = `<template>
  <style>
    #root {
      position: absolute;
      inset: 0;
      pointer-events: none;
    }
    .cap {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 560px;
      padding: 0 150px;
      text-align: center;
      overflow: visible;
    }
    .cap-inner {
      display: inline-block;
      color: #ffffff;
      font-family: "Inter", sans-serif;
      font-weight: 900;
      font-size: 84px;
      line-height: 1.12;
      letter-spacing: -0.02em;
      text-shadow: 0 4px 22px rgba(0, 0, 0, 0.95), 0 0 6px rgba(0, 0, 0, 0.8);
    }
    .w {
      display: inline-block;
    }
  </style>
  <div id="root" data-composition-id="captions" data-width="1080" data-height="1920" data-layout-allow-caption-zone>
${groupHtml}
  </div>
  <script>
    (function () {
      const tl = gsap.timeline({ paused: true });
      document.querySelectorAll("#root .cap").forEach((g) => {
        const s = parseFloat(g.dataset.start);
        const e = s + parseFloat(g.dataset.duration);
        const inner = g.querySelector(".cap-inner");
        tl.fromTo(inner, { opacity: 0, y: 16, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.16, ease: "power3.out" }, s);
        g.querySelectorAll(".w").forEach((w) => {
          tl.fromTo(w, { color: "#ffffff" }, { color: "#ffb21f", duration: 0.06 }, parseFloat(w.dataset.t));
          tl.to(w, { color: "#ffffff", duration: 0.14 }, parseFloat(w.dataset.t) + 0.34);
        });
        tl.to(inner, { opacity: 0, duration: 0.1, ease: "power2.in" }, e - 0.1);
        tl.set(inner, { opacity: 0 }, e);
      });
      window.__timelines["captions"] = tl;
    })();
  </script>
</template>
`;
writeFileSync(join(root, "compositions/captions.html"), captions);

// ---- timing block in world.html
const worldPath = join(root, "compositions/world.html");
let world = readFileSync(worldPath, "utf8");
const block = `/*TIMING*/ const LINES = ${JSON.stringify(lineTimes)}; const M = ${JSON.stringify(marks)}; /*END TIMING*/`;
const next = world.replace(/\/\*TIMING\*\/[\s\S]*?\/\*END TIMING\*\//, block);
if (!next.includes(block)) throw new Error("TIMING markers missing in world.html");
world = next.replace(/const DUR = [\d.]+;/, `const DUR = ${total};`);
writeFileSync(worldPath, world);

// ---- sound cues (mirror the shot times in world.html)
const L = lineTimes;
const cues = [
  ["sfx-hook", "assets/sfx/impact-bass-2.mp3", 0.02, 1.5, 0.5, 11],
  ["sfx-hands", "assets/sfx/whoosh.mp3", marks.zeigefinger - 0.4, 0.57, 0.45, 12],
  ["sfx-land", "assets/sfx/click.mp3", marks.zeigefinger + 0.2, 0.3, 0.7, 13],
  ["sfx-hop", "assets/sfx/whoosh.mp3", marks.fuenf - 0.6, 0.57, 0.4, 12],
  ["sfx-five", "assets/sfx/pop.mp3", marks.fuenf + 0.02, 0.7, 0.5, 13],
  ["sfx-cut", "assets/sfx/whoosh-cinematic.mp3", L.l4.start - 0.6, 2, 0.45, 12],
  ["sfx-tap", "assets/sfx/click.mp3", marks.folg + 0.1, 0.3, 0.7, 13],
  ["amb-1", "assets/audio/hum.mp3", 0, Math.min(14, total), 0.14, 14],
];
if (total > 14)
  cues.push(["amb-2", "assets/audio/hum.mp3", 14, +(total - 14).toFixed(2), 0.18, 15]);
const cueHtml = cues
  .map(
    ([id, src, s, d, v, tr]) =>
      `<audio id="${id}" class="clip" src="${src}" data-start="${s.toFixed(2)}" data-duration="${d.toFixed(2)}" data-track-index="${tr}" data-volume="${v}"></audio>`,
  )
  .join("\n      ");
const indexPath = join(root, "index.html");
let index = readFileSync(indexPath, "utf8");
index = index.replace(
  /<!--CUES-->[\s\S]*?<!--\/CUES-->/,
  `<!--CUES-->\n      ${cueHtml}\n      <!--/CUES-->`,
);
for (const id of ["main", "world", "captions"]) {
  index = index.replace(new RegExp(`(id="${id}"[\\s\\S]*?data-duration=")[^"]*"`), `$1${total}"`);
}
writeFileSync(indexPath, index);

console.log(
  `${words.length} words, ${groups.length} caption groups, source: ${existsSync(wordsPath) ? "voice" : "estimate"}`,
);
console.log(JSON.stringify(marks));
