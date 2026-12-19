// External check (LONGMEMEVAL_CHECK.md): which evidence survives each memory strategy on LongMemEval.
// No model. The strategies are those of core.js, unchanged.
// Data: longmemeval_s_cleaned.json (MIT), in data/longmemeval/ or in the folder named by LONGMEMEVAL_DIR.
//   https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned
// Usage: node --max-old-space-size=6000 experiments/run-longmemeval.mjs
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const CB = require("../core.js");
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = process.env.LONGMEMEVAL_DIR || path.join(ROOT, "data", "longmemeval");
const WINDOWS = [512, 2048, 8192];
const FIRST_PERSON = /\b(i|i'm|i've|i'd|my|we|we're|we've|our|us)\b/i; // same rule as core.js
const firstPerson = (text) => CB.sentences(text).some((s) => FIRST_PERSON.test(s) && !s.trim().endsWith("?"));
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const round = (x) => Math.round(x * 1000) / 1000;
const rate = (a) => ({ rate: round(mean(a)), n: a.length });

const all = JSON.parse(fs.readFileSync(path.join(DIR, "longmemeval_s_cleaned.json"), "utf8"));
const questions = all.filter((q) => !q.question_id.endsWith("_abs"));
const t0 = Date.now();

const items = questions.map((q) => {
  const messages = [];
  const evidence = [];
  for (const session of q.haystack_sessions)
    for (const t of session) {
      if (t.has_answer) evidence.push(messages.length);
      messages.push({ role: t.role, content: t.content });
    }
  const nHistory = messages.length;
  messages.push({ role: "user", content: q.question });
  const answer = String(q.answer).trim().toLowerCase();
  const inEvidence = answer.length >= 4 && evidence.some((i) => messages[i].content.toLowerCase().includes(answer));
  const elsewhere = inEvidence && messages.slice(0, nHistory).some((m, i) => !evidence.includes(i) && m.content.toLowerCase().includes(answer));
  return { id: q.question_id, type: q.question_type, messages, evidence, nHistory, answer, inEvidence, elsewhere };
});

const third = (i, n) => (i / n < 1 / 3 ? "early" : i / n < 2 / 3 ? "middle" : "late");
const convoTokens = items.map((it) => CB.prepare(it.messages).reduce((a, m) => a + m.tokens, 0));
const withString = items.filter((it) => it.inEvidence);
const out = {
  generatedAt: new Date().toISOString().slice(0, 10),
  data: "LongMemEval S, cleaned (xiaowu0162/longmemeval-cleaned, MIT)",
  questions: items.length,
  evidenceMessages: items.reduce((a, it) => a + it.evidence.length, 0),
  conversationTokens: { min: Math.min(...convoTokens), mean: Math.round(mean(convoTokens)), max: Math.max(...convoTokens) },
  messagesPerHistory: Math.round(mean(items.map((it) => it.nHistory))),
  answerString: { questions: withString.length, alsoOutsideEvidence: withString.filter((it) => it.elsewhere).length },
  windows: WINDOWS,
  strategies: {},
};

for (const key of Object.keys(CB.STRATEGIES)) {
  const perWindow = {};
  for (const w of WINDOWS) {
    const verbatim = [];
    const represented = [];
    const allEvidence = [];
    const byPosition = { early: [], middle: [], late: [] };
    const byRole = { user: [], assistant: [] };
    const byFirstPerson = { yes: [], no: [] };
    const answerKept = [];
    const answerKeptClean = [];
    const answerByPlace = { first16: [], beyond: [] };
    const summarisedByPlace = { first16: [], beyond: [] };
    const answerByType = {};
    for (const it of items) {
      const convo = CB.prepare(it.messages);
      const result = CB.STRATEGIES[key].run(convo, w - CB.RESERVE);
      const ctx = CB.buildContext(convo, result);
      let every = true;
      for (const i of it.evidence) {
        const st = result.status.get(i);
        const kept = st === "kept" ? 1 : 0;
        const seen = kept || st === "summary" ? 1 : 0; // verbatim, or represented in the memory block
        verbatim.push(kept);
        represented.push(st === "summary" ? 1 : 0);
        if (!kept) every = false;
        byPosition[third(i, it.nHistory)].push(seen);
        byRole[it.messages[i].role].push(seen);
        byFirstPerson[it.messages[i].role === "user" && firstPerson(it.messages[i].content) ? "yes" : "no"].push(seen);
      }
      allEvidence.push(every ? 1 : 0);
      if (it.inEvidence) {
        const kept = ctx.historyText.includes(it.answer) ? 1 : 0;
        answerKept.push(kept);
        if (!it.elsewhere) answerKeptClean.push(kept);
        (answerByType[it.type] ||= []).push(kept);
        const holder = it.evidence.find((i) => it.messages[i].content.toLowerCase().includes(it.answer));
        const first16 = it.messages[holder].content.split(/\s+/).slice(0, 16).join(" ").toLowerCase().includes(it.answer);
        answerByPlace[first16 ? "first16" : "beyond"].push(kept);
        if (result.status.get(holder) === "summary") summarisedByPlace[first16 ? "first16" : "beyond"].push(kept);
      }
    }
    perWindow[w] = {
      evidenceVerbatim: rate(verbatim),
      evidenceRepresentedOnly: rate(represented),
      allEvidenceVerbatim: rate(allEvidence),
      seenByPosition: Object.fromEntries(Object.entries(byPosition).map(([k, v]) => [k, rate(v)])),
      seenByRole: Object.fromEntries(Object.entries(byRole).map(([k, v]) => [k, rate(v)])),
      seenByFirstPersonUser: Object.fromEntries(Object.entries(byFirstPerson).map(([k, v]) => [k, rate(v)])),
      answerStringKept: rate(answerKept),
      answerStringKeptWhenOnlyInEvidence: rate(answerKeptClean),
      answerStringByPlace: Object.fromEntries(Object.entries(answerByPlace).map(([k, v]) => [k, rate(v)])),
      answerStringWhenHolderSummarised: Object.fromEntries(Object.entries(summarisedByPlace).map(([k, v]) => [k, rate(v)])),
      answerStringByType: Object.fromEntries(Object.entries(answerByType).map(([k, v]) => [k, rate(v)])),
    };
    console.log(key.padEnd(10), String(w).padStart(5), "verbatim", perWindow[w].evidenceVerbatim.rate, "represented", perWindow[w].evidenceRepresentedOnly.rate, "answer string", perWindow[w].answerStringKept.rate, `(${Math.round((Date.now() - t0) / 1000)} s)`);
    fs.writeFileSync(path.join(ROOT, "results", "longmemeval.partial.json"), JSON.stringify({ ...out, strategies: { ...out.strategies, [key]: { label: CB.STRATEGIES[key].label, perWindow } } }, null, 1));
  }
  out.strategies[key] = { label: CB.STRATEGIES[key].label, perWindow };
}
out.seconds = Math.round((Date.now() - t0) / 1000);
fs.writeFileSync(path.join(ROOT, "results", "longmemeval.json"), JSON.stringify(out, null, 1));
fs.rmSync(path.join(ROOT, "results", "longmemeval.partial.json"), { force: true });
console.log(`\n${items.length} questions, ${out.evidenceMessages} evidence messages, answer string in evidence for ${withString.length} (${out.answerString.alsoOutsideEvidence} also elsewhere), ${out.seconds} s`);
