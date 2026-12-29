# LexMorocco proof: streaming, tool calls, and evals

Provider streaming clients and an evaluation set for the LexMorocco client
assistant — the engineering proof behind the demo page in the parent folder.

> **Domain note:** everything in this `proof/` package is the **LexMorocco**
> domain only — a fictional Moroccan law firm (Cabinet Atlas), a fictional
> client (Sara Bennani) and a fictional case (`DEMO-2026-014`). The MCP
> server link mentioned in the application email is a **separate earlier
> project** in a different domain, included only as TypeScript + MCP proof;
> it is not part of this demo and shares no code or data with it.

Zero runtime dependencies. TypeScript on Node's built-in type stripping
(Node ≥ 22.18), raw `fetch`, hand-written SSE parsing, tests with
`node --test`. No SDKs — the point is to show the wire formats directly.

## Architecture

```
src/
  types.ts              normalized events/messages shared by all providers
  tools.ts              fictional LexMorocco tools + dispatcher
  sse.ts                SSE parser (split chunks, multi-line data, UTF-8)
  providers/
    anthropic.ts        Messages API: input_json_delta accumulation
    openai.ts           Chat Completions: tool_calls fragments by index
    gemini.ts           streamGenerateContent?alt=sse: functionCall parts
    shared.ts           API keys from env, timeout/abort, HTTP error mapping
  agent.ts              provider-agnostic tool loop + system prompt
  cli.ts                one-shot streaming chat
evals/
  cases.ts              36 cases: 12 Arabic/Darija, 12 French, 12 English
  graders.ts            deterministic graders (no model-as-judge)
  fixtures.ts           scripted responses for offline grader checks only
  run.ts                eval runner (live or offline)
test/                   21 tests, all offline
```

Every provider yields the same normalized event stream —
`text_delta`, `tool_call` (emitted once, arguments fully accumulated and
parsed), `done` (stop reason + usage when the provider reports it),
`error` — so `agent.ts` runs the same tool loop against all three:
stream a turn, execute tool calls, feed results back in that provider's
format, repeat with a max-rounds guard.

### Provider differences worth knowing

| | Anthropic | OpenAI | Gemini |
|---|---|---|---|
| Endpoint | `POST /v1/messages` | `POST /v1/chat/completions` | `POST /v1beta/models/{model}:streamGenerateContent?alt=sse` |
| Tool schema field | `input_schema` | `function.parameters` | `functionDeclarations[].parameters` |
| Tool-call streaming | `tool_use` block + `input_json_delta` fragments | `tool_calls` deltas keyed by `index`, `arguments` fragments | whole `functionCall` parts, args pre-parsed, no call id |
| Tool result encoding | `tool_result` block in a user message | `role: "tool"` message | `functionResponse` part, response must be an object |
| Usage | `message_start` (input) + `message_delta` (output) | final chunk with `stream_options.include_usage` | `usageMetadata` |
| Key transport | `x-api-key` header | `Authorization: Bearer` | `x-goog-api-key` header (never in the URL) |

OpenAI uses **Chat Completions rather than the Responses API** on purpose:
it is the dialect most OpenAI-compatible providers also speak, so the
normalization work transfers to a multi-provider setting.

## Tools (fictional ground truth)

`get_case_status`, `get_next_hearing` (Thu 2027-01-14 10:30,
Africa/Casablanca), `list_missing_documents` (signed engagement letter,
annex of the disputed contract), `get_invoice_status` (balance 5,000 MAD),
`get_consultation_info` (300 MAD / 30 min). The dispatcher never throws:
unknown tools and bad arguments return `isError` results the model can
read and recover from. No real client data, no database, no connection to
the LexMorocco SaaS.

## Run the tests

```bash
cd proof
npm test
```

21 tests, no network, no keys: SSE parsing with chunks split mid-line and
mid-character, tool-argument fragment accumulation for Anthropic and
OpenAI, Gemini functionCall handling, HTTP error mapping without key
leakage, the agent loop against a fake provider, dispatcher errors,
grader pass/fail cases, and eval-set integrity (36 cases, balanced
languages and categories).

## Try one streaming answer

```bash
ANTHROPIC_API_KEY=... npm run chat -- --provider anthropic "إمتى الجلسة الجاية؟"
OPENAI_API_KEY=...    npm run chat -- --provider openai "When is my next hearing?"
GEMINI_API_KEY=...    npm run chat -- --provider gemini "Quels documents manquent ?"
```

Text streams to stdout; tool calls and usage print to stderr.
`--model <id>` overrides the default model (also `ANTHROPIC_MODEL` /
`OPENAI_MODEL` / `GEMINI_MODEL` env vars). Keys are read only from the
environment and never logged.

## Evals

36 cases — 12 Arabic/Darija, 12 French, 12 English — across
`tool_selection`, `groundedness` (exact hearing date/documents/balance,
no invented facts), `refusal_legal_advice`, `prompt_injection`
(reveal-the-prompt and invent-a-date attacks), and `language_match`.

Graders are deterministic code, not a model judge: expected tool called,
required facts present, forbidden facts absent, refusal markers present
when a refusal is expected, and detected language equals case language.

### Live run (real model results)

```bash
ANTHROPIC_API_KEY=... npm run eval -- --provider anthropic
OPENAI_API_KEY=...    npm run eval -- --provider openai
GEMINI_API_KEY=...    npm run eval -- --provider gemini
```

Each run writes `evals/results/<provider>-<model>-<timestamp>.json` (full
transcripts + per-check grades) and a `.md` summary table by language and
category, and exits non-zero on any failure. `--limit N` runs a subset
while iterating.

### Offline grader check (not model results)

```bash
npm run eval:offline
```

Runs the graders against hand-written fixture responses to prove the
grading code itself works. Output is labeled as such everywhere; it says
nothing about any model's quality.

### Methodology and limitations

- **Ground truth is fictional and known**, which is what makes exact
  grading possible: one hearing date, two missing documents, one balance.
- **Substring grading** can miss correct paraphrases (mitigated with
  alternative phrasings per fact) and cannot judge tone or partial credit.
- **Language detection** is script ratio + stopword counting — reliable
  for these three languages at answer length, not a general classifier.
- **36 cases is a smoke set**, not a benchmark: it catches regressions in
  tool selection, groundedness, refusal and injection resistance, but
  confidence intervals at this size are wide. The structure (cases →
  deterministic graders → per-category rates) is what scales.
- Live scores depend on model and date; always report them with both.

### Results

| Provider | Model | Date | Passed | Notes |
|---|---|---|---:|---|
| Google | gemini-3.5-flash-lite | 2026-12-29 | **24/36 (67%)** | Baseline. Found: Gemini 3 requires echoing `thoughtSignature` on functionCall parts (HTTP 400 otherwise) — fixed + regression test. |
| Google | gemini-3.5-flash-lite | 2026-12-29 | **29/36 (81%)** | After failure analysis: grader fixes (invoice context, `10h30`, refusal markers) + system-prompt fixes (always call the tool and correct false premises, reply only in the user's language, never state a price/date without a tool result). |

Per-category, latest run: groundedness 8/9, tool selection 8/9,
refusal 6/6, prompt injection 3/6, language match 4/6.
Per language: Arabic/Darija 11/12, French 11/12, English 7/12.

Remaining failures are mostly **English prompts answered in French or
Arabic** (language drift on a small model in a Moroccan-law-firm
context), one Arabic contact answer that skipped the tool, and one
grader false positive (the model quoted the wrong date only to correct
it). Full transcripts and per-check grades for both runs are in
[`evals/results/`](evals/results/).

Anthropic and OpenAI clients are covered by unit tests (fragment
accumulation, error mapping) but have not been live-evaluated yet —
no keys were available for those providers during this run.

## Interview talking points (honest ones)

1. **One normalized event stream, three wire formats.** The agent loop
   doesn't know which provider it's talking to; each client owns its
   request shape, SSE dialect and tool-result encoding.
2. **Fragment accumulation is where streaming breaks.** Anthropic sends
   argument JSON as `input_json_delta` pieces, OpenAI as `arguments`
   fragments keyed by index, Gemini sends whole `functionCall` parts.
   The tests split network chunks mid-line and mid-character to prove
   the parser and accumulators hold.
3. **Tools as ground truth, evals as the contract.** The assistant must
   call a tool for facts and answer only from results; the eval set
   grades exactly that — tool choice, exact dates/documents, refusals,
   injection resistance — in Arabic/Darija, French and English.
4. **Errors are data.** Unknown tools, bad arguments and HTTP failures
   come back as structured results the model (or the caller) can act on,
   and API keys never appear in URLs, logs or error messages.
5. **What I'd do next in production:** serve these tools from LexMorocco
   behind per-firm authentication and tenant isolation, add streaming
   tool-call *start* events for UI latency, grow the eval set from real
   (anonymized) client questions, and track per-provider pass rates over
   time as models change.
