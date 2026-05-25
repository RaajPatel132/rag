# RAG Codex · Frontend

A chat-first audit console for the RAG pipeline. Built with **Vite + React +
TypeScript + Zustand**. While a query is in flight the UI renders a live
**Pipeline Theater** — every stage (rewrite → BM25 → dense → fuse → rerank →
context → generate) reports progress, payloads, and timings as they happen.

```
pnpm install   #  or  npm install
pnpm dev       #  → http://localhost:5173
```

The Vite dev server proxies `/v1/*` to `http://localhost:8000`. Until the real
backend lands, the UI is driven by a deterministic-but-jittered mock stream in
[`src/lib/mockStream.ts`](src/lib/mockStream.ts), so the experience runs fully
offline.

---

## Backend requirements — SSE chat stream

The frontend is built around a single streaming endpoint. **Do not** return a
materialised response — every retrieval and generation step must be visible to
the auditor as it occurs.

### `POST /v1/chat`

**Request**

```json
{
  "chat_id": 42,                  // optional · null/missing → create new
  "message": "How does …?",
  "profile": {                    // optional · per-turn overrides
    "hybrid": true,
    "rerank": true,
    "hyde": true,
    "top_k": 10,
    "alpha": 0.6,                 // dense weight, 0..1
    "rerank_threshold": 0.15,
    "temperature": 0.20
  }
}
```

**Response**

`Content-Type: text/event-stream`. Each frame is a standard SSE event with a
named `event:` and a JSON `data:` payload. Frames may interleave (e.g. BM25 and
dense can be emitted as soon as either finishes) but each stage must emit at
least its `*.start` and its terminal event.

### Event taxonomy

| Event              | Direction         | Payload (TypeScript-ish)                                                                                          |
|--------------------|-------------------|-------------------------------------------------------------------------------------------------------------------|
| `turn.start`       | server → client   | `{ turn_id: string, chat_id: number, ts: number }`                                                                |
| `stage.start`      | server → client   | `{ stage: "transform"\|"bm25"\|"vector"\|"fuse"\|"rerank"\|"context"\|"generate" }`                              |
| `query.transform`  | server → client   | `{ original: string, hyde: string, sub_queries: string[], latency_ms: number }`                                   |
| `retrieve.bm25`    | server → client   | `{ latency_ms, results: { id, src, preview, score }[] }`                                                          |
| `retrieve.vector`  | server → client   | `{ latency_ms, results: { id, src, preview, score }[] }`                                                          |
| `retrieve.fuse`    | server → client   | `{ latency_ms, k: 60, results: { id, src, bm25_rank, vec_rank, rrf }[] }`                                         |
| `rerank.in`        | server → client   | `{ count: 20, candidates: { id, src, preview, pre }[] }`                                                          |
| `rerank.progress`  | server → client   | `{ processed, total }`  *(optional, throttled — used to drive a progress bar)*                                    |
| `rerank.out`       | server → client   | `{ latency_ms, kept: number[] /* indices into rerank.in.candidates */, scores: { [candidate_id]: number } }`      |
| `context.assemble` | server → client   | `{ total_tokens, budget: { k, tokens, color }[], blocks: { cid, src, body, tokens, origin: 1..5 }[] }`            |
| `generate.start`   | server → client   | `{ model: "claude-opus-4-7", system_tokens: number }`                                                             |
| `generate.cite`    | server → client   | `{ cid, src, preview, origin: 1..5 }` — registers a citation the LLM may reference as `[Cn]`                      |
| `generate.delta`   | server → client   | `{ delta: string }` — append-only token stream. Whitespace must be preserved.                                     |
| `generate.done`    | server → client   | `{ tokens_in, tokens_out, latency_ms, cost_usd, metrics: { mrr, faithfulness, context_precision } }`              |
| `turn.end`         | server → client   | `{ total_latency_ms }`                                                                                            |
| `error`            | server → client   | `{ stage, message }` — terminates the stream after emission                                                       |

**Ordering invariants**

- `turn.start` is always first; `turn.end` (or `error`) is always last.
- Each `stage.start` is followed eventually by the stage's terminal event.
- `generate.delta` frames are append-only; the UI never replays.
- `generate.cite` frames may arrive **before** the first `generate.delta`; the
  UI tolerates either order.

### Other endpoints

The chat-list, search, and session-management endpoints are simpler and can be
plain JSON — no streaming needed.

| Method | Path                       | Returns                                                                  |
|--------|----------------------------|--------------------------------------------------------------------------|
| GET    | `/v1/chats`                | `{ chats: { id, title, created_at, preview, turns, tokens }[] }`         |
| GET    | `/v1/chats/:id`            | `{ chat: { id, title, messages: Message[], totals } }`                   |
| PATCH  | `/v1/chats/:id`            | `{ title }` → `{ ok: true }`                                             |
| DELETE | `/v1/chats/:id`            | `{ ok: true }`                                                           |
| POST   | `/v1/chats`                | `{ id }` (creates empty chat; or omit and let `/v1/chat` lazy-create)    |

### Recommended server-side notes

- **Backpressure**: flush after every event; do not buffer.
- **Heartbeats**: send a `: ping\n\n` comment every 15 s to keep the connection
  open through middleboxes.
- **Cancellation**: when the client disconnects mid-turn, cancel the LLM call.
  The UI uses `AbortController` and aborts on `esc`.
- **Origin colors**: the `origin` field on `context.assemble.blocks` and
  `generate.cite` is purely cosmetic — assign it however maximises visual
  diversity (e.g. round-robin 1..5 over the surviving rerank candidates).

---

## Project layout

```
src/
├── App.tsx                  — shell composition
├── main.tsx                 — entry
├── state/store.ts           — zustand store + stream reducer
├── lib/
│   ├── types.ts             — domain types (mirror SSE payloads)
│   ├── stageMeta.ts         — pipeline stages, numbers, colors
│   └── mockStream.ts        — offline SSE simulator
├── components/
│   ├── ChatPane.tsx         — left main pane: header + thread + composer
│   ├── ChatList.tsx         — right sidebar of sessions
│   ├── Composer.tsx         — textarea + tri-state send button
│   ├── Message.tsx          — user/assistant message blocks
│   ├── PipelineTheater.tsx  — live, stage-by-stage visualization
│   ├── TraceStrip.tsx       — collapsed post-flight summary
│   └── stages/
│       ├── TransformStage.tsx
│       ├── RetrieveStage.tsx
│       ├── FuseStage.tsx
│       ├── RerankStage.tsx
│       ├── ContextStage.tsx
│       └── GenerateStage.tsx
└── styles/globals.css       — Editorial Codex tokens + layout
```

## Design system — one-paragraph version

Typography pairs **Fraunces** (display serif, 300/400 weight, tight -0.03em
tracking), **JetBrains Mono** (eyebrows, micro-labels, 0.18em tracking,
uppercase), **Manrope** (body). Surfaces are warm ink (`#0e0c08` → `#261f17`)
with a 0.035-opacity SVG noise grain and three radial gradients (plum,
ember, slate-blue). Each pipeline stage owns its own hue: rewrite (plum),
sparse (moss), dense (ember), fuse (saffron), rerank (rust), context
(parchment), generate (gold) — colour as semantic identity rather than
decoration. Transitions use `cubic-bezier(0.4, 0, 0.2, 1)` at 0.6–0.8s for
mechanical, authoritative motion.
