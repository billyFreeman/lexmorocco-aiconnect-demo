# LexMorocco × AI Connect — Client Assistant Demo

A trilingual **English/Arabic/French AI client assistant** prototype for Moroccan law firms,
built with [TensorPass AI Connect](https://github.com/tensorpass/aiconnect).

**Live demo:** https://billyfreeman.github.io/lexmorocco-aiconnect-demo/
**Built by:** Bilal — [@billyFreeman](https://github.com/billyFreeman)

> ⚠️ **Demo with fictional data.** Cabinet Atlas, Sara Bennani and case
> `DEMO-2026-014` are invented. This repository is independent from the
> LexMorocco SaaS: it does not connect to its database, accounts, or any real
> client data. The assistant gives general/demo information only — never legal advice.

## What it shows

Two modes, switched by tabs on one page:

| Mode | Who | What the assistant answers |
|---|---|---|
| **Visitor** | A prospective client of the fictional Cabinet Atlas | Services, first-consultation price/booking, documents to bring, opening hours |
| **Client** | A fictional client tracking her case | Case status, next hearing, missing documents, invoice status |

The page opens in **English by default**, with a language menu in the header
(English | العربية | Français) that switches the whole interface and both
chats — Arabic switches to a full right-to-left layout. The assistant answers
in the visitor's language — English, Arabic (Darija welcome), or French —
using the LexMorocco palette
(navy `#0d1b2e`, teal `#009688`, gold `#c9a227`).

## How it works

- **Chat UI:** AI Connect Web Components (`<aiconnect-chat>`) loaded from jsDelivr —
  no build step, one static `index.html`.
- **Grounded answers:** instead of letting the model invent facts, the page gives
  each chat a `tools` object (`listTools` / `callTool`, the no-MCP-server route
  from the [AI Connect docs](https://tensorpass.app/docs/modules/web-components)).
  The model must call tools such as `get_next_hearing` or
  `list_missing_documents` before answering, and the system prompt forbids legal
  advice and outcome predictions.
- **Fictional data layer:** the tools return hard-coded demo data. In a real
  LexMorocco integration these same tools would be served by the SaaS (per-firm,
  authenticated, tenant-isolated) — that integration is deliberately **not** in
  this demo.

## Run it

Any static server works:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

### Add your TensorPass site key

Every AI Connect site needs a public site key to enable free answers and
Sign in with TensorPass ([site key docs](https://tensorpass.app/docs/quickstart/site-key)):

1. Sign in at <https://plan.tensorpass.app/sites> and create a key for your
   domain (for GitHub Pages, your `*.github.io` domain; the key also works on
   `localhost` while you test).
2. In `index.html`, replace the placeholder at the top of the page script:

   ```js
   const TENSORPASS_SITE_KEY = "tpk_REPLACE_ME"; // <- your public key
   ```

   The key is public by design — it belongs in the page code, like a
   publishable key. Never put a private API key in this repository.

Without a key the page still loads and shows a warning banner; visitors can
connect their own AI account, but free answers and Sign in with TensorPass
stay off.

### Deploy

Push this folder to a new public GitHub repository and enable GitHub Pages
(Settings → Pages → deploy from `main`), or drop `index.html` on any static host.

## Engineering proof: streaming, tool calls, evals

The [`proof/`](proof/) folder holds the provider-side engineering behind
this assistant, in the **LexMorocco domain only** (same fictional Cabinet
Atlas / Sara Bennani / `DEMO-2026-014` data): hand-written streaming
clients for the Anthropic, OpenAI and Gemini APIs (raw fetch + SSE, zero
dependencies) normalized behind one event stream, a provider-agnostic
tool loop over the LexMorocco tools, and a 36-case eval set
(Arabic/Darija, French, English) with deterministic graders for tool
selection, groundedness, legal-advice refusal, prompt injection and
language match. 35 offline tests cover SSE parsing, tool-argument
fragment accumulation, the agent loop, the per-turn language rule and the
graders:

```bash
cd proof && npm test
ANTHROPIC_API_KEY=... npm run eval -- --provider anthropic
```

See [`proof/README.md`](proof/README.md) for architecture, methodology
and limitations. Note: the MCP server link in my application email is a
separate earlier project in a different domain, included only as
TypeScript + MCP proof — it is not part of this demo and shares no code
or data with it.

## Why I built this

I'm building **LexMorocco**, practice-management software for Moroccan law
firms (clients, cases, hearings, documents, invoices), including Arabic/French
OCR intake — creating a client from a CIN card and extracting summaries and
hearing agendas from scanned court PDFs. A client-facing assistant is the
natural next surface: clients constantly ask "when is my hearing?" and "which
documents are still missing?", and AI Connect lets a firm answer those
questions on the visitor's own AI account. This prototype explores that
experience in Arabic/French/English with RTL support, with tool-grounded answers and a hard
no-legal-advice boundary, before any integration into the real product.

## Roadmap (real integration, later)

- Serve the same tools from LexMorocco behind firm/client authentication with
  tenant isolation and audit logs.
- WhatsApp handover: escalate to the firm when a question needs a lawyer.
- Darija voice notes for clients who prefer speaking to typing.

## License

MIT — see the AI Connect repository for its own license (Apache-2.0).
