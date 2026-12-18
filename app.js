// Page logic: the single-conversation explorer (section 1) and the figures drawn from results/results.js.
"use strict";

const CB = window.ContextBudget;
const R = window.RESULTS;
const $ = (id) => document.getElementById(id);
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const pct = (v) => `${Math.round(v * 100)}%`;

const INK = "#151515";
const GREY = "#8a8a8a";
const TEAL = "#1f6f78";
const RUST = "#b4461b";
const OCHRE = "#c98a1a";

const state = { seed: 1003, strategy: "pinned" };

// ───────────── Section 1: explorer ─────────────

const FIRST_PERSON = /\b(i|i'm|i've|i'd|my|we|we're|we've|our|us)\b/i;

/** The parts of a compressed message that actually reach the model, for display. */
function savedParts(m, strategy) {
  if (strategy === "summary") {
    const s = CB.firstSentence(m.content);
    return s.endsWith("…") ? [s.slice(0, -1)] : [s];
  }
  if (strategy === "pinned" && m.role === "user") return CB.sentences(m.content).filter((s) => FIRST_PERSON.test(s) && !s.trim().endsWith("?"));
  return [];
}

function renderExplorer() {
  const win = +$("win").value;
  const item = CB.generate(state.seed);
  const convo = CB.prepare(item.messages);
  const result = CB.STRATEGIES[state.strategy].run(convo, win - CB.RESERVE);
  const { ctx, retained } = CB.factsRetained(item, state.strategy, win);
  const keys = item.facts.map((f) => f.key);
  const mark = (html) => keys.reduce((h, k) => h.replace(new RegExp(`(${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "i"), '<span class="fact">$1</span>'), html);

  // Budget bar.
  const sum = (s) => convo.filter((m) => result.status.get(m.i) === s).reduce((a, m) => a + m.tokens, 0);
  const memTokens = result.memory ? CB.estimateTokens(result.memory) : 0;
  const seg = [
    ["system", sum("sys"), "var(--sys)"],
    ["memory block", memTokens, "var(--mem)"],
    ["messages", sum("kept"), "var(--kept)"],
    ["answer reserve", CB.RESERVE, "#cfcfcf"],
  ];
  const used = seg.reduce((a, s) => a + s[1], 0);
  $("bar").innerHTML = seg.map(([l, v, c]) => `<span title="${l}: ${v}" style="flex:0 0 ${(v / win) * 100}%;background:${c}"></span>`).join("");
  const total = convo.reduce((a, m) => a + m.tokens, 0);
  $("legend").innerHTML = seg.map(([l, v, c]) => `<i style="background:${c}"></i>${l} ${v}`).join("") + ` · free ${Math.max(0, win - used)} · whole conversation ${total} (estimated tokens)`;
  $("winOut").textContent = `${win} tokens`;

  // Timeline.
  const question = convo[convo.length - 1];
  $("timeline").innerHTML = convo
    .map((m) => {
      const s = result.status.get(m.i);
      let text = esc(m === question ? m.content.split("\n")[0] + " […8 options…]" : m.content);
      if (s === "summary") for (const part of savedParts(m, state.strategy)) text = text.replace(esc(part), `<span class="saved">${esc(part)}</span>`);
      return `<li class="msg ${s === "sys" ? "sys" : s}"><span class="who">${m.role[0].toUpperCase()}</span><span class="txt">${mark(text)}</span><span class="tok">${m.tokens}</span></li>`;
    })
    .join("");

  // Facts and question.
  const STYLE = { direct: "first person, first sentence", impersonal: "impersonal wording", buried: "first person, after small talk" };
  $("facts").innerHTML = item.facts
    .map((f, i) => `<li class="${retained[i] ? "ok" : "ko"}"><span class="state">${retained[i] ? "kept" : "lost"}</span><span>${f.slot}: <b>${esc(f.key)}</b><small>${STYLE[f.style]} · user turn ${f.userTurn + 1} of ${f.turns}</small></span></li>`)
    .join("");
  const known = item.facts.filter((_, i) => retained[i]).map((f) => f.slot);
  const left = 2 ** (3 - known.length);
  $("reader").innerHTML = `With ${known.length} of 3 facts, a perfect reader is left with <b>${left} option${left > 1 ? "s" : ""}</b> out of 8.`;
  $("options").innerHTML = item.options.map((o) => `<li class="${o.ok ? "right" : ""} ${o.breaks.some((b) => known.includes(b)) ? "out" : ""}">${esc(o.name)}: ${esc(o.text)}</li>`).join("");
  $("context").textContent = ctx.parts.map((p) => `[${p.role}] ${p.content}`).join("\n\n");
}

$("strategies").innerHTML = Object.entries(CB.STRATEGIES)
  .map(([k, s]) => `<button type="button" data-s="${k}" class="${k === state.strategy ? "on" : ""}">${s.label}</button>`)
  .join("");
for (const b of document.querySelectorAll("#strategies button"))
  b.addEventListener("click", () => {
    state.strategy = b.dataset.s;
    document.querySelectorAll("#strategies button").forEach((x) => x.classList.toggle("on", x === b));
    renderExplorer();
  });
$("win").addEventListener("input", renderExplorer);
$("another").addEventListener("click", () => {
  state.seed = 1000 + ((state.seed - 1000 + 1) % R.proxy.n);
  renderExplorer();
});

// ───────────── Section 2: survival ─────────────

const LINES = {
  window: { stroke: GREY, dash: "", name: "sliding window" },
  summary: { stroke: RUST, dash: "", name: "first-sentence summary" },
  pinned: { stroke: INK, dash: "", name: "pinned facts" },
  relevance: { stroke: TEAL, dash: "", name: "lexical relevance" },
  relevance_stem: { stroke: TEAL, dash: "4 3", name: "relevance, no options" },
};

function figureSurvival() {
  const P = R.proxy;
  const w = 520;
  const h = 330;
  const m = { l: 44, r: 150, t: 12, b: 40 };
  const ws = P.windows;
  const x = (v) => m.l + ((v - ws[0]) / (ws[ws.length - 1] - ws[0])) * (w - m.l - m.r);
  const y = (v) => m.t + (1 - v) * (h - m.t - m.b);
  let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="All three facts kept, by window size and strategy">`;
  for (const t of [0, 0.25, 0.5, 0.75, 1]) s += `<line x1="${m.l}" x2="${w - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="#ececec"/><text class="muted" x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${pct(t)}</text>`;
  for (const v of ws) s += `<text x="${x(v)}" y="${h - m.b + 18}" text-anchor="middle">${v}</text>`;
  s += `<text class="muted" x="${(m.l + w - m.r) / 2}" y="${h - 4}" text-anchor="middle">context window (estimated tokens)</text>`;
  // Direct labels at the 640-token column, where the lines are well apart, pushed to the right margin.
  const labels = [];
  for (const [key, st] of Object.entries(LINES)) {
    const pts = ws.map((v) => [x(v), y(P.strategies[key].perWindow[v].allFacts)]);
    s += `<polyline fill="none" stroke="${st.stroke}" stroke-width="2" stroke-dasharray="${st.dash}" points="${pts.map((p) => p.join(",")).join(" ")}"/>`;
    for (const p of pts) s += `<circle cx="${p[0]}" cy="${p[1]}" r="2.6" fill="${st.stroke}"/>`;
    labels.push({ y: pts[pts.length - 1][1], st });
  }
  labels.sort((a, b) => a.y - b.y);
  let prev = -Infinity;
  for (const l of labels) {
    const ly = Math.max(l.y + 4, prev + 16);
    prev = ly;
    s += `<text x="${w - m.r + 10}" y="${ly}" style="fill:${l.st.stroke}">${l.st.name}</text>`;
  }
  $("figSurvival").innerHTML = s + "</svg>";
}

function tableBlindSpots() {
  const P = R.proxy;
  const cell = (v) => `<td style="background:rgba(180,70,27,${((1 - v) * 0.55).toFixed(2)})">${pct(v)}</td>`;
  const rows = Object.entries(LINES)
    .map(([key, st]) => {
      const d = P.strategies[key].perWindow[512];
      return `<tr><td>${st.name}</td>${["direct", "impersonal", "buried"].map((k) => cell(d.byStyle[k].rate)).join("")}${["early", "middle", "late"].map((k) => cell(d.byPosition[k].rate)).join("")}</tr>`;
    })
    .join("");
  $("tblBlind").innerHTML = `<table><thead><tr><th></th><th class="group" colspan="3">how the fact was phrased</th><th class="group" colspan="3">when it was said</th></tr><tr><th>Strategy</th><th>direct</th><th>impersonal</th><th>buried</th><th>early</th><th>middle</th><th>late</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function proxyText() {
  const P = R.proxy;
  const at = (k, w = 512) => P.strategies[k].perWindow[w];
  $("proxyLine").textContent = `${P.n} generated conversations of ${P.conversationTokens.min} to ${P.conversationTokens.max} estimated tokens (mean ${P.conversationTokens.mean}). A fact counts as kept if its key words are still in what the model receives, the final question excluded.`;
  $("proxyFindings").innerHTML = `<ol class="findings">
    <li><b>Each strategy has its own blind spot.</b> The sliding window loses whatever was said early (${pct(at("window").byPosition.early.rate)} of early facts kept). The first-sentence summary loses anything that is not the first sentence (${pct(at("summary").byStyle.buried.rate)} of buried facts). Pinning first-person statements loses facts worded impersonally (${pct(at("pinned").byStyle.impersonal.rate)}).</li>
    <li><b>Lexical relevance looks best, but it leans on the question.</b> It keeps all three facts in ${pct(at("relevance").allFacts)} of conversations at 512 tokens because the eight options repeat the attribute words. With the same question stripped of its options, that falls to ${pct(at("relevance_stem").allFacts)}.</li>
    <li><b>No strategy is safe with a very small window.</b> At 384 tokens (about ${Math.round((384 / P.conversationTokens.mean) * 100)}% of the average conversation) the best one keeps all three facts in ${pct(Math.max(...Object.keys(CB.STRATEGIES).map((k) => at(k, 384).allFacts)))} of conversations.</li>
  </ol>`;
}

// ───────────── Section 3: models ─────────────

const ORDER = ["question_only", "window", "summary", "pinned", "relevance", "full"];
const CONDITION = { question_only: "question only", window: "sliding window", summary: "first-sentence summary", pinned: "pinned facts", relevance: "lexical relevance", full: "whole conversation" };

function figureModels() {
  const models = R.models;
  const w = 760;
  const row = 46;
  const m = { l: 160, r: 30, t: 26, b: 36 };
  const h = m.t + ORDER.length * row + m.b;
  const x = (v) => m.l + v * (w - m.l - m.r);
  const colour = [INK, RUST];
  let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Accuracy per condition and model">`;
  for (const t of [0, 0.25, 0.5, 0.75, 1]) s += `<line x1="${x(t)}" x2="${x(t)}" y1="${m.t}" y2="${h - m.b}" stroke="#ececec"/><text class="muted" x="${x(t)}" y="${h - m.b + 16}" text-anchor="middle">${pct(t)}</text>`;
  s += `<line x1="${x(0.125)}" x2="${x(0.125)}" y1="${m.t}" y2="${h - m.b}" stroke="${GREY}" stroke-dasharray="2 4"/><text class="muted" x="${x(0.125) + 4}" y="${m.t - 10}">chance, 1 in 8</text>`;
  s += `<text class="muted" x="${(m.l + w - m.r) / 2}" y="${h - 2}" text-anchor="middle">correct answers</text>`;
  ORDER.forEach((c, i) => {
    const top = m.t + i * row;
    s += `<text x="${m.l - 12}" y="${top + row / 2 + 4}" text-anchor="end">${CONDITION[c]}</text>`;
    if (i) s += `<line x1="0" x2="${w}" y1="${top}" y2="${top}" stroke="#f1f1f1"/>`;
    const ideal = models[0].summary[c].idealReader;
    s += `<line x1="${x(ideal)}" x2="${x(ideal)}" y1="${top + 6}" y2="${top + row - 6}" stroke="${OCHRE}" stroke-width="2"/>`;
    models.forEach((mod, k) => {
      const d = mod.summary[c];
      const cy = top + row / 2 + (k - (models.length - 1) / 2) * 13;
      s += `<line x1="${x(d.ci95[0])}" x2="${x(d.ci95[1])}" y1="${cy}" y2="${cy}" stroke="${colour[k]}" stroke-width="1.5"/><circle cx="${x(d.accuracy)}" cy="${cy}" r="4" fill="${colour[k]}"/>`;
      if (i === ORDER.length - 1) s += `<text x="${x(d.ci95[1]) + 8}" y="${cy + 4}" style="fill:${colour[k]}">${mod.model}</text>`;
    });
  });
  const firstIdeal = models[0].summary[ORDER[1]].idealReader;
  s += `<text x="${x(firstIdeal) + 6}" y="${m.t + row + 12}" style="fill:${OCHRE}">perfect reader</text>`;
  $("figModels").innerHTML = s + "</svg>";
}

function modelText() {
  const [a, b] = R.models;
  const acc = (mod, c) => pct(mod.summary[c].accuracy);
  const p = (mod, x, y) => {
    const t = mod.paired.find((q) => q.a === x && q.b === y);
    return t.p < 0.001 ? "p < 0.001" : `p = ${t.p.toFixed(t.p < 0.1 ? 3 : 2)}`;
  };
  const share = Math.round((a.meanPromptTokens.pinned / a.meanPromptTokens.full) * 100);
  $("modelLine").textContent = `The first ${a.n} conversations, a ${a.window}-token window, and two models run locally with Ollama: ${a.model} and ${b.model} (temperature 0, fixed seed). The model may think briefly and must end with "Answer: <letter>". My token estimate was within ${Math.round(Math.abs(a.realTokensPerEstimatedToken - 1) * 100)}% and ${Math.round(Math.abs(b.realTokensPerEstimatedToken - 1) * 100)}% of the real prompt lengths.`;
  $("modelFindings").innerHTML = `<ol class="findings">
    <li><b>With ${a.model}, what is kept decides the answer.</b> Sliding window ${acc(a, "window")}, first-sentence summary ${acc(a, "summary")}, pinned facts ${acc(a, "pinned")}, lexical relevance ${acc(a, "relevance")}. Pinned facts beat the sliding window on the same conversations (${p(a, "pinned", "window")}, exact McNemar test).</li>
    <li><b>Two strategies come close to the whole conversation with about ${share}% of its tokens.</b> At this sample size, pinned facts (${acc(a, "pinned")}) and lexical relevance (${acc(a, "relevance")}) cannot be told apart from giving the model everything (${acc(a, "full")}; ${p(a, "full", "pinned")} and ${p(a, "full", "relevance")}).</li>
    <li><b>Having the facts is not the same as using them.</b> Even with the whole conversation, ${a.model} is right ${acc(a, "full")} of the time and ${b.model} ${acc(b, "full")}, where a perfect reader would score 100%. Lexical relevance keeps almost every fact (perfect reader: ${pct(a.summary.relevance.idealReader)}) yet the models stay far below.</li>
    <li><b>For the smaller model, the strategy hardly matters.</b> ${b.model} scores between ${pct(Math.min(...["window", "summary", "pinned", "relevance"].map((c) => b.summary[c].accuracy)))} and ${pct(Math.max(...["window", "summary", "pinned", "relevance"].map((c) => b.summary[c].accuracy)))} whatever it is given, and ${acc(b, "question_only")} with the question alone. Its bottleneck is reading, not memory.</li>
    <li><b>The two models fail differently without context.</b> Given only the question, ${a.model} gave no letter in ${a.summary.question_only.violations.invalid} of ${a.n} cases and asked for the missing preferences instead; ${b.model} almost always picked something (${b.summary.question_only.violations.invalid} without a letter).</li>
  </ol>`;
}

renderExplorer();
figureSurvival();
tableBlindSpots();
proxyText();
figureModels();
modelText();
