// Shared logic (browser + Node): token estimate, memory strategies, synthetic conversation generator.
// No dependencies. In the browser everything is attached to window.ContextBudget.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ContextBudget = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const RESERVE = 96; // tokens kept free for the model's answer

  // ───────────── Text helpers ─────────────

  /** Rough token estimate: 1.33 tokens per word + 4 per message. Compared with a real tokenizer in experiments/. */
  const estimateTokens = (text) => Math.ceil(text.trim().split(/\s+/).filter(Boolean).length * 1.33) + 4;

  const STOP = new Set(
    "the a an and or of to in on at for with by is are be it this that we you i our my your me us do does did can could should would will what where when how who which there their them they from as about near last thing thanks any into than then also very one all not no per each only".split(" "),
  );
  const contentWords = (text) => new Set((text.toLowerCase().match(/[a-zà-ÿ0-9'-]+/g) || []).filter((w) => w.length > 2 && !STOP.has(w)));
  const sentences = (text) => text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const firstSentence = (text) => {
    const w = (sentences(text)[0] ?? "").split(/\s+/); // an empty message has no sentence
    return w.length > 16 ? w.slice(0, 16).join(" ") + "…" : w.join(" ");
  };

  /** [{role, content}] → messages with index and token estimate. */
  const prepare = (messages) => messages.map((m, i) => ({ i, role: m.role, content: m.content, tokens: estimateTokens(m.content) }));

  function parse(text) {
    return prepare(
      text
        .split(/\n\s*\n/)
        .map((b) => b.trim())
        .filter(Boolean)
        .map((block) => {
          const m = block.match(/^(system|user|assistant)\s*:\s*([\s\S]*)$/i);
          return { role: m ? m[1].toLowerCase() : "user", content: (m ? m[2] : block).replace(/\s+/g, " ").trim() };
        }),
    );
  }

  // ───────────── Memory strategies ─────────────
  // Each takes (convo, budget) and returns { status: Map(index → "sys" | "kept" | "summary" | "dropped"), memory }.
  // The final user message (the question) is always kept: a strategy that drops the question is not a strategy.

  function base(convo) {
    const sys = convo.filter((m) => m.role === "system");
    const rest = convo.filter((m) => m.role !== "system");
    const question = rest[rest.length - 1];
    const status = new Map(convo.map((m) => [m.i, "dropped"]));
    sys.forEach((m) => status.set(m.i, "sys"));
    status.set(question.i, "kept");
    return { history: rest.slice(0, -1), question, status, used: sys.reduce((a, m) => a + m.tokens, 0) + question.tokens };
  }

  function fillNewest(list, status, budget) {
    let used = 0;
    for (let k = list.length - 1; k >= 0; k--) {
      if (used + list[k].tokens > budget) break;
      used += list[k].tokens;
      status.set(list[k].i, "kept");
    }
  }

  /** Keep the newest messages that fit. */
  function slidingWindow(convo, budget) {
    const b = base(convo);
    fillNewest(b.history, b.status, budget - b.used);
    return { status: b.status, memory: "" };
  }

  /** Newest messages verbatim; every older message is reduced to its first sentence (extractive, no model). */
  function firstSentenceSummary(convo, budget) {
    const b = base(convo);
    const block = (lines) => (lines.length ? `Summary of earlier turns:\n- ${lines.join("\n- ")}` : "");
    for (let keep = b.history.length; keep >= 0; keep--) {
      const kept = b.history.slice(b.history.length - keep);
      const older = b.history.slice(0, b.history.length - keep);
      const keptTokens = kept.reduce((a, m) => a + m.tokens, 0);
      let lines = older.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${firstSentence(m.content)}`);
      // Every older message must be represented in the summary; verbatim messages give way first.
      // Only when nothing is kept verbatim may the summary lose its oldest lines.
      if (keep === 0) while (lines.length && b.used + estimateTokens(block(lines)) > budget) lines = lines.slice(1);
      const memory = block(lines);
      if (b.used + keptTokens + (memory ? estimateTokens(memory) : 0) <= budget) {
        kept.forEach((m) => b.status.set(m.i, "kept"));
        older.slice(older.length - lines.length).forEach((m) => b.status.set(m.i, "summary"));
        return { status: b.status, memory };
      }
    }
    return { status: b.status, memory: "" };
  }

  const FIRST_PERSON = /\b(i|i'm|i've|i'd|my|we|we're|we've|our|us)\b/i;

  /**
   * Any declarative user sentence written in the first person is copied to a memory block.
   * The rule is deliberately domain-free (no keyword list): it also pins small talk, and it misses
   * facts stated impersonally ("The budget is capped at 20 euros").
   */
  function pinnedFacts(convo, budget) {
    const b = base(convo);
    const facts = [];
    const sources = [];
    for (const m of b.history) {
      if (m.role !== "user") continue;
      for (const s of sentences(m.content)) {
        if (FIRST_PERSON.test(s) && !s.trim().endsWith("?")) {
          facts.push(s.trim());
          sources.push(m.i);
        }
      }
    }
    const block = () => (facts.length ? `Things the user said about themselves:\n- ${facts.join("\n- ")}` : "");
    while (facts.length && b.used + estimateTokens(block()) > budget) {
      facts.shift();
      sources.shift();
    }
    const memory = block();
    fillNewest(b.history, b.status, budget - b.used - (memory ? estimateTokens(memory) : 0));
    for (const i of sources) if (b.status.get(i) === "dropped") b.status.set(i, "summary");
    return { status: b.status, memory };
  }

  /**
   * Keep the messages that share the most content words with the query (ties: newer first).
   * The query is the final question unless `queryText` is given (used to test a question without its options).
   */
  function lexicalRelevance(convo, budget, queryText) {
    const b = base(convo);
    const q = contentWords(queryText ?? b.question.content);
    const scored = b.history.map((m, k) => {
      const w = contentWords(m.content);
      let overlap = 0;
      for (const x of q) if (w.has(x)) overlap++;
      return { m, score: overlap + 0.15 * (k / b.history.length) };
    });
    let used = b.used;
    for (const { m } of scored.sort((x, y) => y.score - x.score)) {
      if (used + m.tokens > budget) continue;
      used += m.tokens;
      b.status.set(m.i, "kept");
    }
    return { status: b.status, memory: "" };
  }

  const STRATEGIES = {
    window: { label: "Sliding window", run: slidingWindow },
    summary: { label: "First-sentence summary", run: firstSentenceSummary },
    pinned: { label: "Pinned first-person facts", run: pinnedFacts },
    relevance: { label: "Lexical relevance", run: lexicalRelevance },
  };

  /** What the model receives, in order: system, memory block, kept messages. `history` excludes the final question. */
  function buildContext(convo, result) {
    const question = convo.filter((m) => m.role !== "system").pop();
    const parts = [];
    for (const m of convo) if (result.status.get(m.i) === "sys") parts.push({ role: "system", content: m.content });
    if (result.memory) parts.push({ role: "memory", content: result.memory });
    for (const m of convo) if (result.status.get(m.i) === "kept") parts.push({ role: m.role, content: m.content });
    const history = parts.filter((p) => p.content !== question.content || p.role !== "user");
    return { parts, historyText: history.map((p) => p.content).join("\n").toLowerCase(), question };
  }

  // ───────────── Synthetic conversations ─────────────
  // A user plans a group dinner. Three constraints (diet, budget, area) are stated somewhere in the
  // conversation, each in one of three phrasings. The final question has 8 options (see generate()):
  // exactly one satisfies all three constraints.

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const DIETS = [
    { key: "vegetarian", ok: "fully vegetarian menu", bad: "grilled meat specialities" },
    { key: "vegan", ok: "fully vegan menu", bad: "cheese and charcuterie boards" },
    { key: "gluten-free", ok: "certified gluten-free kitchen", bad: "fresh pasta and wood-fired pizza" },
    { key: "seafood", ok: "no fish or shellfish on the menu", bad: "oyster and shellfish bar", avoid: true },
  ];
  const AREAS = ["the train station", "the old town", "the riverside", "the university", "the covered market", "the botanical garden"];
  const BUDGETS = [15, 20, 25, 30];
  const NAMES = ["Le Comptoir", "Chez Lou", "La Verrière", "Maison Tilleul", "L'Atelier", "Le Passage", "Café Miro", "La Table Ronde"];

  const PHRASINGS = ["direct", "impersonal", "buried"];
  const SMALL_TALK = ["Thanks, that helps a lot.", "Good to know, I had no idea.", "That sounds lovely.", "Okay, that is clearer now."];

  function factSentence(slot, value, style) {
    const first = style !== "impersonal";
    if (slot === "diet") {
      if (value.avoid) return first ? `I'm allergic to ${value.key}, so we have to avoid it completely.` : `Anything with ${value.key} is ruled out for this dinner.`;
      return first ? `I'm ${value.key}, so the place has to work for that.` : `The dinner has to be ${value.key}.`;
    }
    if (slot === "budget") return first ? `We can spend at most ${value} euros per person.` : `The budget is capped at ${value} euros per person.`;
    return first ? `We are staying next to ${value}, and I want to eat close to it.` : `The dinner should be within walking distance of ${value}.`;
  }
  const factKey = (slot, value) => (slot === "diet" ? value.key : slot === "budget" ? `${value} euros` : value);

  const FILLER = [
    ["What is the best way to get around the city?", "Public transport covers the centre well. A day ticket is usually the cheapest option if you plan more than three trips, and most central areas are easy to cross on foot in under half an hour."],
    ["Is there a museum worth visiting on a Saturday morning?", "The city museum is a good choice for a group, with a permanent collection on local history and a temporary exhibition that changes every season. Booking online avoids the queue at weekends, and the visit takes about ninety minutes."],
    ["What should we do if it rains?", "A rainy day works well for indoor visits. The covered passages, the main library and the cinema museum are all sheltered, and several cafés nearby are pleasant places to wait for a shower to pass."],
    ["Any idea for a walk with a nice view?", "The hill above the centre has the widest view. A funicular goes up in a few minutes, and the walk back down through the gardens takes about forty minutes at an easy pace. The light is best at the end of the afternoon."],
    ["Do shops open on Sunday?", "Most shops close on Sunday, apart from bakeries and some food shops in the morning. Markets are open until early afternoon, and museums keep their usual hours."],
    ["Is it worth renting bikes?", "Yes, for a short stay it is convenient. The bike-sharing stations are everywhere, the first half hour is cheap, and the riverbanks have separate cycle paths that are comfortable even for occasional cyclists."],
    ["What time do people usually have dinner here?", "Restaurants generally serve from seven in the evening, and most kitchens take last orders around half past nine. On Friday and Saturday it is safer to book a table, especially for a group."],
    ["Where can we get a good coffee in the morning?", "Independent coffee shops have multiplied over the last years. Look for those that roast their own beans, usually open from eight, and note that many are closed on Monday."],
    ["Is the city safe at night?", "The centre is busy and generally safe in the evening. As anywhere, keep an eye on your belongings in crowded places and prefer well-lit main streets when walking back late."],
    ["Can we visit a market?", "The main food market runs every morning except Monday. It is busiest between ten and noon, and many stalls offer small plates you can eat on the spot, which makes it a nice stop before lunch."],
    ["How early should we be at the station for the return?", "Twenty minutes before departure is enough for a regional train. The platforms are announced about fifteen minutes ahead, and there are lockers if you want to leave your bags during the last day."],
    ["Is there something special to see in the evening?", "The main monuments are lit after dark, and the walk along the river is popular. In summer there are often free concerts on the squares, listed on the tourist office website."],
  ];
  const ACKS = ["Noted, I will keep that in mind.", "Understood.", "Got it, thanks for telling me.", "All right, that is useful to know."];

  /**
   * One synthetic conversation.
   * @returns {{messages, facts: [{slot, key, style, userTurn, turns}], options, answer}}
   */
  function generate(seed) {
    const rnd = mulberry32(seed);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const shuffle = (arr) => {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };

    const diet = pick(DIETS);
    const budget = pick(BUDGETS);
    const [area, otherArea] = shuffle(AREAS);
    const nTurns = 7 + Math.floor(rnd() * 6); // 7–12 user turns before the question (12 distinct filler topics)
    const fillers = shuffle(FILLER);
    const turns = [];
    for (let t = 0; t < nTurns; t++) {
      const [q, a] = fillers[t % fillers.length];
      turns.push({ user: [q], assistant: a });
    }

    // Place each fact in a distinct user turn, with a random phrasing.
    const slots = shuffle(["diet", "budget", "area"]);
    const places = shuffle([...Array(nTurns).keys()]).slice(0, 3);
    const facts = slots.map((slot, k) => {
      const style = pick(PHRASINGS);
      const value = slot === "diet" ? diet : slot === "budget" ? budget : area;
      const sentence = factSentence(slot, value, style);
      const turn = turns[places[k]];
      // "buried": the fact comes after small talk and the question, so it is never the first sentence.
      if (style === "buried") turn.user = [pick(SMALL_TALK), turn.user[0], sentence];
      else turn.user = [sentence, turn.user[0]];
      turn.assistant = `${pick(ACKS)} ${turn.assistant}`;
      return { slot, key: factKey(slot, value), style, userTurn: places[k], turns: nTurns };
    });

    // Multiple-choice question, full factorial: every combination of (diet ok/not, price ok/not, area ok/not)
    // appears once, so each attribute value is shared by exactly half of the options and the right answer
    // cannot be guessed from the options alone. A reader who knows k of the 3 facts can narrow the choice
    // to 2^(3-k) options: chance is 1/8, and all three facts are needed to be sure.
    const names = shuffle(NAMES);
    const raw = [];
    for (const dietOk of [true, false])
      for (const priceOk of [true, false])
        for (const areaOk of [true, false]) {
          const price = priceOk ? budget - 1 - Math.floor(rnd() * 4) : budget + 6 + Math.floor(rnd() * 7);
          const breaks = [!dietOk && "diet", !priceOk && "budget", !areaOk && "area"].filter(Boolean);
          raw.push({ ok: breaks.length === 0, breaks, text: `${dietOk ? diet.ok : diet.bad}, ${price} euros per person, near ${areaOk ? area : otherArea}` });
        }
    const options = shuffle(raw).map((o, i) => ({ ...o, letter: "ABCDEFGH"[i], name: names[i] }));
    const question = `Thanks for all this. Which of these restaurants should I book for our dinner?\n${options.map((o) => `${o.letter}. ${o.name}: ${o.text}`).join("\n")}\nThink briefly if you need to, then finish with a line of the form: Answer: <letter>`;

    const messages = [{ role: "system", content: "You are a helpful assistant for someone planning a short trip with friends. Be brief and concrete." }];
    for (const t of turns) {
      messages.push({ role: "user", content: t.user.join(" ") });
      messages.push({ role: "assistant", content: t.assistant });
    }
    messages.push({ role: "user", content: question });
    return { seed, messages, facts, options, answer: options.find((o) => o.ok).letter };
  }

  /** Which facts are still present in what the model receives (the question itself is excluded from the search). */
  function factsRetained(item, strategyKey, windowTokens, queryText) {
    const convo = prepare(item.messages);
    const result = STRATEGIES[strategyKey].run(convo, windowTokens - RESERVE, queryText);
    const ctx = buildContext(convo, result);
    return { ctx, retained: item.facts.map((f) => ctx.historyText.includes(f.key.toLowerCase())) };
  }

  return { RESERVE, STRATEGIES, PHRASINGS, estimateTokens, contentWords, firstSentence, sentences, prepare, parse, buildContext, generate, factsRetained, mulberry32 };
});
