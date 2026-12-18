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

## Limits

- **Synthetic conversations, one task.** Twelve filler topics, three kinds of fact, three phrasings. Real conversations are messier, and facts get corrected or contradicted.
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

**2026-12-18.** The limitation on the question-only baseline now gives the measured size of the price cue (22% by picking the cheapest option) and states that the perfect-reader reference is too low when the budget is the missing fact. No number in the tables changed.

## Related work I am aware of

This is not a literature review. Two papers shaped how I framed the question: Liu et al., "Lost in the Middle: How Language Models Use Long Contexts" (position of a fact in the context changes whether it is used), and Packer et al., "MemGPT: Towards LLMs as Operating Systems" (explicit memory management for limited context windows).

## Files

```
core.js                 strategies, token estimate, conversation generator (browser + Node)
experiments/            the three scripts above
results/                proxy.json, model-*.json (raw), results.js (for the page)
index.html, app.js      the page: explorer and figures
```

## Citing

See `CITATION.cff`.

## Licence and credits

MIT.
