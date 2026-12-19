# Context budget

A small measured study: when a conversation no longer fits in a small model's context window, which way of choosing what to keep preserves the facts the last question needs, and does a small model then answer correctly?

**[Live page](https://1rh7.github.io/context-budget/)** · everything runs locally. The first experiment needs only Node; the second needs [Ollama](https://ollama.com) and two small models.

![One conversation: what each strategy keeps](docs/explorer.png)

## Question

Small language models are attractive because they run on ordinary hardware, but their context windows are short. Once a conversation outgrows the window, the system has to drop or compress something. I wanted to know:

1. Which facts does each simple strategy lose, and why?
2. If the facts are still in the context, does a small model actually use them?

## Method

**Conversations.** `core.js` generates conversations from a seed. A user plans a dinner and, somewhere among 7 to 12 turns of unrelated questions, states three constraints: a diet, a budget per person, and an area. Each constraint is phrased in one of three ways:

| Phrasing | Example |
|---|---|
| direct | "I'm vegan, so the place has to work for that. What should we do if it rains?" |
| impersonal | "The budget is capped at 15 euros per person. Do shops open on Sunday?" |
| buried | "Thanks, that helps a lot. Is it worth renting bikes? We are staying next to the old town, and I want to eat close to it." |

**Question.** The last message lists eight restaurants, one for every combination of (diet ok or not, price ok or not, area ok or not). Exactly one satisfies all three constraints. Because each attribute value is shared by half of the options, the answer cannot be guessed from the options alone (an earlier four-option version could be, so I replaced it). A reader who knows *k* of the three facts can narrow the choice to 2^(3−k) options: this gives a "perfect reader" score for any context.

**Strategies.** All four always keep the system prompt and the question, and reserve 96 tokens for the answer.

| Strategy | What it keeps |
|---|---|
| Sliding window | the newest messages that fit |
| First-sentence summary | newest messages verbatim; every older message reduced to its first sentence |
| Pinned first-person facts | every declarative user sentence in the first person, copied to a memory block; then the newest messages |
| Lexical relevance | the messages sharing the most content words with the question |

They are deliberately simple baselines. No embeddings, no model-written summaries.

**Experiment 1 (no model).** 300 conversations, six window sizes. A fact counts as kept if its key words are still in what the model would receive, the question excluded.

**Experiment 2 (two small models).** The first 60 conversations at a 640-token window, plus two reference conditions (whole conversation, question only), sent to `gemma4:e2b` and `qwen3:1.7b` through Ollama at temperature 0 with a fixed seed. The model may reason briefly and must end with `Answer: <letter>`. Conditions are compared on the same conversations with an exact McNemar test.

## Results

### Each strategy has its own blind spot

> **Read with the external check below.** These numbers are for conversations I generated. On LongMemEval (2026-12-19) the blind spots are confirmed, but the order of the strategies is not.

![Survival by window size, and by phrasing and position](docs/survival.png)

Share of individual facts kept at a 512-token window (conversations average 910 estimated tokens):

| Strategy | direct | impersonal | buried | said early | middle | late |
|---|---:|---:|---:|---:|---:|---:|
| Sliding window | 23% | 20% | 22% | **0%** | **0%** | 70% |
| First-sentence summary | 66% | 63% | **0%** | 13% | 53% | 65% |
| Pinned first-person facts | 100% | **15%** | 100% | 66% | 68% | 84% |
| Lexical relevance | 89% | 99% | 88% | 90% | 91% | 96% |
| Lexical relevance, question without options | 28% | 79% | 26% | 32% | 34% | 68% |

- The sliding window loses whatever was said early, however it was said.
- The first-sentence summary loses every fact that is not a first sentence.
- Pinning first-person statements loses facts that are worded impersonally.
- Lexical relevance looks best, but only because the eight options repeat the attribute words. With the same question stripped of its options, all three facts survive in 3% of conversations instead of 77%.

### What the models do with it

![Accuracy per condition for two small models](docs/models.png)

Correct answers out of 60, with 95% Wilson intervals. "Perfect reader" is the score of an ideal reader of the same context.

| Condition | Prompt tokens | Perfect reader | gemma4:e2b | qwen3:1.7b |
|---|---:|---:|---:|---:|
| Question only | 258 | 12.5% | 8% [4–18] | 33% [23–46] |
| Sliding window | 524 | 36% | 25% [16–37] | 33% [23–46] |
| First-sentence summary | 551 | 54% | 47% [35–59] | 43% [32–56] |
| Pinned first-person facts | 521 | 71% | 63% [51–74] | 33% [23–46] |
| Lexical relevance | 538 | 97% | 65% [52–76] | 48% [36–61] |
| Whole conversation | 871 | 100% | 67% [54–77] | 45% [33–58] |

- **With gemma4:e2b, what is kept decides the answer.** Pinned facts beat the sliding window on the same conversations (26 conversations right only with pinned facts, 3 only with the window; p < 0.001).
- **Two strategies come close to the whole conversation with about 60% of its tokens.** At this sample size, pinned facts (63%) and lexical relevance (65%) cannot be told apart from giving the model everything (67%; p = 0.82 and p = 1.00).
- **Having the facts is not the same as using them.** With the whole conversation in context, the two models are right 67% and 45% of the time. Lexical relevance keeps nearly every fact (perfect reader 97%), yet neither model gets close to that.
- **For the smaller model the strategy hardly matters.** qwen3:1.7b scores between 33% and 48% whatever it receives, and 33% with the question alone. Its bottleneck is reading, not memory.
- **The models fail differently without context.** Given only the question, gemma4:e2b gave no letter in 39 of 60 cases and asked for the missing preferences instead; qwen3:1.7b almost always picked something.

My token estimate (1.33 tokens per word plus 4 per message) was within 2% and 4% of the real prompt lengths reported by the two models.

## External check on LongMemEval

Added on 2026-12-19. The plan, with what would count against each claim, was committed before anything was computed: [LONGMEMEVAL_CHECK.md](LONGMEMEVAL_CHECK.md). It covers experiment 1 only (what each strategy keeps). No model is involved.

**Data.** [LongMemEval](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned) (Wu et al., ICLR 2025; MIT licence), "S" setting: 470 questions that have an answer, each with a history of about 493 messages (about 107,000 tokens by this study's estimate) in which the benchmark marks the 886 messages that hold the evidence. The strategies are those of `core.js`. The windows are 512, 2,048 and 8,192 tokens, so every strategy has to drop more than 90% of the history.

Two string measures. *Evidence seen*: the evidence message is still there, verbatim or as a line of a memory block. *Answer string kept*: for the 136 questions whose gold answer appears word for word in an evidence message, that string is still in what the model would receive.

| Strategy | Evidence seen, 512 | 2,048 | 8,192 | Answer string kept, 512 | 2,048 | 8,192 |
|---|---:|---:|---:|---:|---:|---:|
| Sliding window | 0% | 1% | 8% | 0% | 3% | 13% |
| First-sentence summary | 5% | 25% | 91% | 2% | 11% | 34% |
| Pinned first-person facts | 6% | 27% | 91% | 7% | 32% | 78% |
| Lexical relevance | 44% | 55% | 67% | 69% | 79% | 92% |

| Claim on generated conversations | On LongMemEval | Verdict |
|---|---|---|
| 1. The sliding window loses whatever was said early | Evidence from the first and middle thirds of the history: 0% kept at every window. Even late evidence: 0%, 2% and 21% | holds |
| 2. The first-sentence summary loses a fact that is not a first sentence | When the evidence message is summarised, the answer string survives in 93% to 100% of cases if it lies in the first 16 words, and in 10% to 19% if it lies beyond (n = 6, 39 and 101). That is above the 10% I had set as the limit | **holds in direction, fails my own criterion** |
| 3. Pinning first-person statements loses everything else | Evidence said by the assistant (54 messages) or with no first-person sentence: 0% at every window, against 6%, 29% and 98% for first-person user evidence | holds |
| 4. Lexical relevance only looked best because the options repeated the fact words; with the question alone it collapsed | It keeps the answer string in 69% of questions at 512 tokens. That is under the 90% I had set, so by my criterion the claim is not contradicted. It did not collapse either: it is ten times above the next strategy | **criterion not met, but the warning was overstated** |
| 5. Order at 512 tokens with a plain question: pinned facts, summary, lexical relevance, sliding window | Lexical relevance 69%, pinned facts 7%, summary 2%, sliding window 0% | **does not hold** |

**What this changes.**

- On real questions, word overlap with the question is by far the best of the four strategies, at every window. In the generated task the question ("Which of these restaurants should I book?") shared no word with the facts once its options were removed. A real question usually names what it is about ("What play did I attend at the local community theater?"). The collapse I reported came from my question, not from the strategy.
- The two "memory block" strategies do not scale. They were designed for conversations of 900 tokens. Here the block alone exceeds the window, the code drops its oldest lines, and the strategy turns into a sliding window over summaries: at 512 tokens nothing from the first two thirds of the history survives.
- The blind spot of pinned facts is real but rare in this benchmark: 822 of the 886 evidence messages are first-person statements by the user. What the assistant itself said (54 messages) is lost every time.
- The summary's blind spot matters more here than in my conversations: the answer lies in the first 16 words of its message in only 30 of the 136 questions.

**Limits of the check.** A kept string is not a correct answer. Measure 2 covers 136 of 470 questions, because many gold answers (computed dates, counts, preferences) never appear word for word; in 83 of the 136 the string also appears somewhere outside the evidence, which is one reason claim 2's figure is not zero. The token count is an estimate. Experiment 2 (do the models then answer correctly) was not repeated: scoring free-text answers needs a judge model, and the benchmark's own judge is a paid API.

**A bug found on the way.** `firstSentence` crashed on an empty message, which the generated conversations never contained. It is fixed in `core.js`; `results/proxy.json` is identical before and after the fix.

Reproduce: download `longmemeval_s_cleaned.json` from the link above into `data/longmemeval/`, then `node --max-old-space-size=6000 experiments/run-longmemeval.mjs` (about 25 minutes; writes `results/longmemeval.json`).

## Limits

- **Synthetic conversations, one task.** Twelve filler topics, three kinds of fact, three phrasings. Real conversations are messier, and facts get corrected or contradicted. The external check above shows what this hid: on real questions the order of the strategies is different.
- **Small samples.** Sixty conversations per condition give intervals of about ±12 points. Six paired tests per model are reported without correction for multiple comparisons.
- **Two models, one run each.** Other models, prompts or quantisations may behave differently.
- **The price is a cue, so "perfect reader" is too pessimistic when the budget is missing.** Restaurants within the budget are all cheaper than the others. On the 300 conversations, picking the cheapest option is right 22% of the time with no fact at all, against the 12.5% the perfect-reader column assumes. qwen3:1.7b rarely picked an over-budget option even without knowing the budget, and its 33% with the question alone is consistent with this cue.
- **"Kept" is a string match.** It says the words are present, not that they are understood.
- **Reasoning allowed here, not in the follow-up.** This experiment lets the model think before answering; [knows-it-forgot](https://github.com/1rh7/knows-it-forgot) forces an immediate letter. Accuracies are not comparable across the two.

## What I would do next

- Replace the first-sentence rule with a summary written by the model itself, and count what it drops.
- Replace word overlap with embedding similarity, and test it on questions that do not name the attributes.
- Find out why the models fail with everything in context: is it the eight-way comparison, the numeric budget, or the distance between fact and question?
- Run the task with people: after reading what each strategy kept, can they tell what the assistant has forgotten?

**Follow-up:** [knows-it-forgot](https://github.com/1rh7/knows-it-forgot) asks whether the models notice when a fact they need is gone.

## Reproduce

```bash
node experiments/run-proxy.mjs                    # experiment 1, a few seconds, deterministic
node experiments/run-model.mjs gemma4:e2b 60 640  # experiment 2, about 4 minutes per model on a laptop GPU
node experiments/run-model.mjs qwen3:1.7b 60 640
node experiments/summarise.mjs                    # paired tests + results/results.js for the page
```

Then open `index.html` (no build step, no dependencies). Raw answers for every conversation and condition are in `results/model-*.json`.

## Corrections

**2026-12-19.** Added the external check on LongMemEval. The order of the strategies found on generated conversations does not hold there, and the warning about lexical relevance was overstated: it came from a question that shared no word with the facts. The original numbers are unchanged and still describe the generated conversations. A crash of `firstSentence` on empty messages was fixed; no earlier result changed.

**2026-12-18.** The limitation on the question-only baseline now gives the measured size of the price cue (22% by picking the cheapest option) and states that the perfect-reader reference is too low when the budget is the missing fact. No number in the tables changed.

## Related work I am aware of

This is not a literature review. Two papers shaped how I framed the question: Liu et al., "Lost in the Middle: How Language Models Use Long Contexts" (position of a fact in the context changes whether it is used), and Packer et al., "MemGPT: Towards LLMs as Operating Systems" (explicit memory management for limited context windows).

## Files

```
core.js                 strategies, token estimate, conversation generator (browser + Node)
experiments/            the three scripts above
results/                proxy.json, model-*.json (raw), results.js (for the page)
LONGMEMEVAL_CHECK.md    plan of the external check, written before it was run
experiments/run-longmemeval.mjs, results/longmemeval.json   the check and its numbers
index.html, app.js      the page: explorer and figures
```

## Citing

See `CITATION.cff`.

## Licence and credits

MIT.
