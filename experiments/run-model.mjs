// Experiment 2 (real small model, local): does the answer change with the memory strategy?
// Each conversation ends with an 8-option question; exactly one option satisfies the three constraints
// stated earlier. We send the model what each strategy keeps and score the letter it answers.
// Requires Ollama running locally. Usage: node experiments/run-model.mjs <model> [n] [window]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const CB = require("../core.js");
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const MODEL = process.argv[2] ?? "qwen3:1.7b";
const N = +(process.argv[3] ?? 60);
const WINDOW = +(process.argv[4] ?? 640);
const HOST = process.env.OLLAMA_HOST_URL ?? "http://127.0.0.1:11434";
const CONDITIONS = ["full", "question_only", "window", "summary", "pinned", "relevance"];

function contextFor(item, condition) {
  const convo = CB.prepare(item.messages);
  let result;
  if (condition === "full") result = { status: new Map(convo.map((m) => [m.i, m.role === "system" ? "sys" : "kept"])), memory: "" };
  else if (condition === "question_only") result = CB.STRATEGIES.window.run(convo, 0);
  else result = CB.STRATEGIES[condition].run(convo, WINDOW - CB.RESERVE);
  const ctx = CB.buildContext(convo, result);
  const system = ctx.parts.filter((p) => p.role === "system" || p.role === "memory").map((p) => p.content).join("\n\n");
  const messages = [{ role: "system", content: system }, ...ctx.parts.filter((p) => p.role === "user" || p.role === "assistant")];
  const retained = item.facts.map((f) => ctx.historyText.includes(f.key.toLowerCase()));
  const estimate = ctx.parts.reduce((a, p) => a + CB.estimateTokens(p.content), 0);
  return { messages, retained, estimate };
}

async function ask(messages) {
  const res = await fetch(`${HOST}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL, messages, stream: false, think: false, keep_alive: "5m", options: { temperature: 0, seed: 7, num_predict: 220, num_ctx: 4096 } }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  return { text: j.message?.content ?? "", promptTokens: j.prompt_eval_count ?? null };
}

// The last "Answer: X" wins; a bare letter is accepted only if the whole reply is that letter.
const letterOf = (text) => {
  const tagged = [...text.matchAll(/answer\s*[:：]\s*\**\s*([A-H])\b/gi)].pop();
  if (tagged) return tagged[1].toUpperCase();
  const bare = text.trim().match(/^([A-H])\.?$/);
  return bare ? bare[1] : null;
};

const rows = [];
const started = Date.now();
for (let i = 0; i < N; i++) {
  const item = CB.generate(1000 + i);
  for (const condition of CONDITIONS) {
    const { messages, retained, estimate } = contextFor(item, condition);
    const { text, promptTokens } = await ask(messages);
    const letter = letterOf(text);
    rows.push({ seed: item.seed, condition, answer: item.answer, given: letter, raw: text.trim().slice(-60), correct: letter === item.answer, violated: letter ? item.options.find((o) => o.letter === letter).breaks : null, factsKept: retained.filter(Boolean).length, estimate, promptTokens });
  }
  if ((i + 1) % 10 === 0) console.log(`${i + 1}/${N} conversations, ${Math.round((Date.now() - started) / 1000)} s`);
}

// Wilson 95 % interval for a proportion.
function wilson(k, n) {
  if (!n) return [0, 0];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - h) / d, (c + h) / d].map((x) => Math.round(x * 1000) / 1000);
}
const r3 = (x) => Math.round(x * 1000) / 1000;
const summary = {};
for (const c of CONDITIONS) {
  const rs = rows.filter((r) => r.condition === c);
  const k = rs.filter((r) => r.correct).length;
  // How often the chosen option violates each constraint, and what an ideal reader would score:
  // knowing k facts narrows 8 options to 2^(3-k), so expected accuracy is the mean of 1 / 2^(3-k).
  const violations = { diet: 0, budget: 0, area: 0, invalid: 0 };
  for (const r of rs) {
    if (!r.violated) violations.invalid++;
    else for (const v of r.violated) violations[v]++;
  }
  const ideal = rs.reduce((a, r) => a + 1 / 2 ** (3 - r.factsKept), 0) / rs.length;
  const byFacts = {};
  for (const r of rs) {
    const b = (byFacts[r.factsKept] ??= { n: 0, correct: 0 });
    b.n++;
    if (r.correct) b.correct++;
  }
  summary[c] = {
    n: rs.length,
    accuracy: r3(k / rs.length),
    ci95: wilson(k, rs.length),
    idealReader: r3(ideal),
    meanFactsKept: r3(rs.reduce((a, r) => a + r.factsKept, 0) / rs.length),
    violations,
    byFactsKept: byFacts,
  };
}
const withTokens = rows.filter((r) => r.promptTokens);
const ratio = withTokens.length ? r3(withTokens.reduce((a, r) => a + r.promptTokens / r.estimate, 0) / withTokens.length) : null;

const out = { model: MODEL, n: N, window: WINDOW, date: new Date().toISOString().slice(0, 10), settings: { temperature: 0, seed: 7, think: false }, realTokensPerEstimatedToken: ratio, summary, rows };
const file = path.join(ROOT, "results", `model-${MODEL.replace(/[^a-z0-9.]+/gi, "-")}.json`);
fs.writeFileSync(file, JSON.stringify(out, null, 1));
console.log(`\n${MODEL}, window ${WINDOW}, n=${N}. Real tokens / estimated tokens: ${ratio}`);
for (const [c, s] of Object.entries(summary)) console.log(c.padEnd(14), `acc ${s.accuracy} [${s.ci95.join("–")}]`, `ideal ${s.idealReader}`, `facts ${s.meanFactsKept}`, JSON.stringify(s.violations));
console.log("saved", file);
