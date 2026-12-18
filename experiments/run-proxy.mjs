// Experiment 1 (no model): which facts survive each memory strategy, as a function of window size,
// phrasing and position. Deterministic: same seeds → same numbers.
// Usage: node experiments/run-proxy.mjs
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const CB = require("../core.js");
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const N = 300;
const WINDOWS = [256, 384, 512, 640, 768, 1024];
const items = Array.from({ length: N }, (_, i) => CB.generate(1000 + i));
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const round = (x) => Math.round(x * 1000) / 1000;

const lengths = items.map((it) => CB.prepare(it.messages).reduce((a, m) => a + m.tokens, 0));
const out = {
  generatedAt: new Date().toISOString().slice(0, 10),
  n: N,
  windows: WINDOWS,
  conversationTokens: { min: Math.min(...lengths), mean: Math.round(mean(lengths)), max: Math.max(...lengths) },
  strategies: {},
};

const third = (f) => (f.userTurn / f.turns < 1 / 3 ? "early" : f.userTurn / f.turns < 2 / 3 ? "middle" : "late");

// "relevance_stem": same strategy, but the query is the question without its answer options,
// to see how much lexical relevance owes to the options repeating the attribute words.
const stemOf = (it) => it.messages.at(-1).content.split("\n")[0];
const CONDITIONS = [...Object.keys(CB.STRATEGIES).map((k) => ({ id: k, key: k, label: CB.STRATEGIES[k].label })), { id: "relevance_stem", key: "relevance", label: "Lexical relevance (question without options)", stem: true }];

for (const { id, key, label, stem } of CONDITIONS) {
  const perWindow = {};
  for (const w of WINDOWS) {
    const all = [];
    const perFact = [];
    const byStyle = { direct: [], impersonal: [], buried: [] };
    const byPosition = { early: [], middle: [], late: [] };
    for (const it of items) {
      const { retained } = CB.factsRetained(it, key, w, stem ? stemOf(it) : undefined);
      all.push(retained.every(Boolean) ? 1 : 0);
      retained.forEach((r, k) => {
        perFact.push(r ? 1 : 0);
        byStyle[it.facts[k].style].push(r ? 1 : 0);
        byPosition[third(it.facts[k])].push(r ? 1 : 0);
      });
    }
    perWindow[w] = {
      allFacts: round(mean(all)),
      perFact: round(mean(perFact)),
      byStyle: Object.fromEntries(Object.entries(byStyle).map(([k, v]) => [k, { rate: round(mean(v)), n: v.length }])),
      byPosition: Object.fromEntries(Object.entries(byPosition).map(([k, v]) => [k, { rate: round(mean(v)), n: v.length }])),
    };
  }
  out.strategies[id] = { label, perWindow };
}

fs.writeFileSync(path.join(ROOT, "results", "proxy.json"), JSON.stringify(out, null, 2));
console.log(`conversations: ${N}, tokens min/mean/max: ${out.conversationTokens.min}/${out.conversationTokens.mean}/${out.conversationTokens.max}`);
console.log("\nShare of conversations where all 3 facts survive:");
console.log(["window", ...Object.keys(out.strategies)].join("\t"));
for (const w of WINDOWS) console.log([w, ...Object.values(out.strategies).map((s) => s.perWindow[w].allFacts)].join("\t"));
console.log("\nPer-fact survival at 512 tokens, by phrasing:");
for (const [k, s] of Object.entries(out.strategies)) console.log(k, JSON.stringify(Object.fromEntries(Object.entries(s.perWindow[512].byStyle).map(([a, b]) => [a, b.rate]))));
console.log("\nPer-fact survival at 512 tokens, by position:");
for (const [k, s] of Object.entries(out.strategies)) console.log(k, JSON.stringify(Object.fromEntries(Object.entries(s.perWindow[512].byPosition).map(([a, b]) => [a, b.rate]))));
