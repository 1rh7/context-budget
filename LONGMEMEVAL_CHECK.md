# External check on LongMemEval

**Written and committed on 2026-12-19, before anything was computed on the benchmark.**

## Why

Experiment 1 of this study measured which facts survive four memory strategies on conversations that I generated: one task, three kinds of fact, three phrasings, about 900 tokens. Its first stated limit is "Synthetic conversations, one task." This check applies the same four strategies, with the same code (`core.js`, unchanged), to conversations and questions that I did not write.

It covers experiment 1 only (what is kept). Experiment 2 (whether a model then answers correctly) is not repeated: scoring free-text answers needs a judge model, and the benchmark's own judge is a paid API.

## Data

LongMemEval (Wu et al., ICLR 2025), cleaned version, "S" setting, from Hugging Face (`xiaowu0162/longmemeval-cleaned`, licence MIT, file `longmemeval_s_cleaned.json`, SHA-256 beginning `d6f21ea9`). 500 questions, each with a history of about 48 chat sessions; the benchmark marks the messages that hold the answer (`has_answer`). The 30 abstention questions have no answer in the history and are left out: 470 questions. The data is not copied into this repository.

## Measurement

Each history is given to a strategy as one conversation: all its messages in order, then the question as the last user message. Windows: 512, 2,048 and 8,192 estimated tokens (the histories are far longer, so every strategy must drop almost everything). Script: `experiments/run-longmemeval.mjs`.

Two measures, both string matches as in the study:

1. **Evidence messages kept.** Share of the benchmark's evidence messages that are still present verbatim, and share that are only represented in a memory block (first sentence, or pinned sentence).
2. **Answer string kept.** For the questions whose gold answer (at least 4 characters) appears word for word in an evidence message: is that string still in what the model would receive, the question excluded? The number of such questions is reported, as is how often the string also appears outside the evidence messages.

Breakdowns: position of the evidence in the history (first, middle or last third of the messages), who said it (user or assistant), whether the message has a declarative first-person sentence, and whether the answer string lies in the first 16 words of its message.

## What the study claims, and what would count against it

| Claim on generated conversations | Counts against it on LongMemEval |
|---|---|
| 1. The sliding window loses whatever was said early, however it was said | evidence from the first or middle third kept in more than 5% of cases at 512 tokens |
| 2. The first-sentence summary loses every fact that is not a first sentence | the answer string kept in more than 10% of cases when it lies beyond the first 16 words (among messages that are summarised, not kept verbatim) |
| 3. Pinning first-person statements keeps what the user says about themselves and loses the rest | evidence said by the assistant, or with no first-person sentence, kept as often as first-person user evidence |
| 4. Lexical relevance looked best only because the eight options repeated the attribute words; with the question alone it kept all three facts in 3% of conversations | lexical relevance keeps the answer string in 90% of questions or more at 512 tokens: the collapse was specific to my question |
| 5. Order of the strategies at 512 tokens, per fact, question without options: pinned facts, then first-sentence summary, then lexical relevance, then sliding window | a different order on the answer-string measure |

Claims 1 to 3 follow largely from how the strategies are built; what the check adds for them is the size of the loss on real conversations. Claims 4 and 5 are open. Whatever comes out is reported.

## Limits stated in advance

- "Kept" is a string match. A kept answer string is not a correct answer, and many gold answers (dates computed from two sessions, counts, preferences) never appear word for word: they are outside measure 2.
- The token count is the study's estimate (1.33 tokens per word plus 4 per message), not a tokenizer.
- The strategies were designed for conversations of 900 tokens. On histories of about 120,000 tokens the summary and the pinned block alone exceed the window, and the code then drops their oldest lines. That behaviour is part of what is measured.
- One benchmark, English, no model.
