// ───────────────────────────────────────────────────────────
// mockStream — emulates the server-sent event stream the real
// backend will eventually emit. Lets the UI be developed and
// demoed standalone. See README for the SSE contract.
// ───────────────────────────────────────────────────────────

import type {
  ContextBlock, FusedHit, RerankCandidate, RetrievalHit,
} from "./types";

export type StreamEvent =
  | { event: "turn.start"; data: { turn_id: string; ts: number } }
  | { event: "stage.start"; data: { stage: string } }
  | { event: "query.transform"; data: { original: string; hyde: string; sub_queries: string[]; latency_ms: number } }
  | { event: "retrieve.bm25";   data: { latency_ms: number; results: RetrievalHit[] } }
  | { event: "retrieve.vector"; data: { latency_ms: number; results: RetrievalHit[] } }
  | { event: "retrieve.fuse";   data: { latency_ms: number; k: number; results: FusedHit[] } }
  | { event: "rerank.in";       data: { count: number; candidates: RerankCandidate[] } }
  | { event: "rerank.progress"; data: { processed: number; total: number } }
  | { event: "rerank.out";      data: { latency_ms: number; kept: number[]; scores: Record<string, number> } }
  | { event: "context.assemble"; data: { total_tokens: number; budget: { k: string; tokens: number; color: string }[]; blocks: ContextBlock[] } }
  | { event: "generate.start"; data: { model: string; system_tokens: number } }
  | { event: "generate.delta"; data: { delta: string } }
  | { event: "generate.cite";  data: { cid: number; src: string; preview: string; origin: 1|2|3|4|5 } }
  | { event: "generate.done";  data: { tokens_in: number; tokens_out: number; latency_ms: number; cost_usd: number; metrics: { mrr: number; faithfulness: number; context_precision: number } } }
  | { event: "turn.end";       data: { total_latency_ms: number } }
  | { event: "error";          data: { stage: string; message: string } };

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const jitter = (base: number, frac = 0.25) =>
  Math.round(base * (1 + (Math.random() - 0.5) * frac));

// canned corpus fragments — variety, not realism
const SRCS = [
  { id: "2005.11401", src: "2005.11401 · p.4",  preview: "Reciprocal rank fusion combines ranked lists by summing 1/(k+rᵢ) across retrievers." },
  { id: "2104.08663", src: "2104.08663 · p.12", preview: "Rank-based combination is robust to incompatible score distributions." },
  { id: "2104.08663", src: "2104.08663 · p.11", preview: "We report nDCG@10 across 18 datasets for BM25, dense, and hybrid systems." },
  { id: "2310.11511", src: "2310.11511 · p.9",  preview: "Self-RAG critiques retrieval and may discard low-utility passages prior to generation." },
  { id: "2310.11511", src: "2310.11511 · p.10", preview: "Fusion at rank level avoids calibration problems of summing raw similarity scores." },
  { id: "1901.04085", src: "1901.04085 · p.2",  preview: "BM25 remains a strong sparse baseline complementary to dense embeddings." },
  { id: "1901.04085", src: "1901.04085 · p.3",  preview: "Cross-encoders score joint query-document relevance at the cost of latency." },
  { id: "2009.06732", src: "2009.06732 · p.8",  preview: "Dense retrieval captures paraphrastic recall but is weak on rare entities." },
  { id: "2009.06732", src: "2009.06732 · p.6",  preview: "Rare-entity recall benefits from sparse retrievers that vector approaches miss." },
  { id: "2212.10496", src: "2212.10496 · p.7",  preview: "HyDE generates a hypothetical document and embeds it as the query." },
  { id: "2212.10496", src: "2212.10496 · p.6",  preview: "HyDE bridges the gap between query and document language." },
  { id: "2401.18059", src: "2401.18059 · p.3",  preview: "Long-context degradation appears when retrieval passes redundant chunks." },
];

function pick<T>(arr: T[], n: number): T[] {
  const a = [...arr].sort(() => Math.random() - 0.5);
  return a.slice(0, n);
}

const HYDE_TEMPLATES = [
  "A complete answer would explain that this technique decomposes the problem by ranking candidate evidence from multiple retrieval methods and combining their positions rather than their raw scores; this rank-based view avoids issues with heterogeneous score distributions and yields a robust top-k.",
  "Briefly: the system relies on independent retrievers (a sparse lexical scorer and a dense embedding model), executes both against the same corpus, then merges their orderings with a smoothing constant in the denominator to dampen the contribution of low ranks.",
  "The pipeline reformulates the query through a hypothetical answer, embeds that hypothetical, and uses it for nearest-neighbor search — decoupling the user's terse phrasing from the verbose corpus language and improving recall on under-specified questions.",
];

const ANSWER_TEMPLATES = [
  "Hybrid retrieval works by running two complementary retrievers in parallel — a lexical scorer ([C2]) and a dense embedding scorer ([C1]) — and then merging their ranked lists with reciprocal rank fusion ([C3]). Because the fusion is rank-based rather than score-based, it is robust to the very different score distributions produced by each retriever. The result is then passed to a cross-encoder reranker which scores query-document pairs jointly ([C4]).",
  "Reciprocal rank fusion sums 1 / (k + rᵢ) over each retriever's ranking, with k typically set to 60 ([C2]). Documents that rank highly in any retriever are rewarded; documents absent from a ranking contribute zero. This is preferred over score summation because the dense and sparse retrievers operate on incompatible scales ([C3]). In practice, hybrid retrieval recovers rare named entities the dense channel would otherwise miss ([C5]).",
];

// ─────────────────────────────────────────────────────────
// the simulator — yields typed events with realistic timing
// ─────────────────────────────────────────────────────────
export async function* mockTurn(query: string): AsyncGenerator<StreamEvent> {
  const turnId = `t_${Date.now().toString(36)}`;
  yield { event: "turn.start", data: { turn_id: turnId, ts: Date.now() } };

  // ── transform ──
  yield { event: "stage.start", data: { stage: "transform" } };
  await sleep(jitter(280));
  const hyde = HYDE_TEMPLATES[Math.floor(Math.random() * HYDE_TEMPLATES.length)];
  yield {
    event: "query.transform",
    data: {
      original: query,
      standalone: query,   // mock — no real reformulation
      hyde,
      sub_queries: [
        `definition of ${query.split(" ").slice(0, 4).join(" ").toLowerCase()}`,
        `how does ${query.toLowerCase()} work`,
        `failure modes of ${query.toLowerCase()}`,
      ],
      latency_ms: jitter(280),
    },
  } as any;

  // ── retrieve bm25 + vector (in parallel, but emit sequentially) ──
  yield { event: "stage.start", data: { stage: "bm25" } };
  await sleep(jitter(180));
  const bmRaw = pick(SRCS, 8).map((s, i) => ({
    id: s.id, src: s.src, preview: s.preview,
    score: +(20 - i * 1.8 + (Math.random() - 0.5) * 1.2).toFixed(2),
  })) as RetrievalHit[];
  yield { event: "retrieve.bm25", data: { latency_ms: jitter(180), results: bmRaw } };

  yield { event: "stage.start", data: { stage: "vector" } };
  await sleep(jitter(220));
  const vecRaw = pick(SRCS, 8).map((s, i) => ({
    id: s.id, src: s.src, preview: s.preview,
    score: +(0.92 - i * 0.04 + (Math.random() - 0.5) * 0.03).toFixed(3),
  })) as RetrievalHit[];
  yield { event: "retrieve.vector", data: { latency_ms: jitter(220), results: vecRaw } };

  // ── fuse ──
  yield { event: "stage.start", data: { stage: "fuse" } };
  await sleep(jitter(60, 0.4));
  const fused = buildFused(bmRaw, vecRaw);
  yield { event: "retrieve.fuse", data: { latency_ms: jitter(8, 0.6), k: 60, results: fused } };

  // ── rerank ──
  yield { event: "stage.start", data: { stage: "rerank" } };
  const inCount = 20;
  const cands: RerankCandidate[] = Array.from({ length: inCount }, (_, i) => {
    const s = SRCS[i % SRCS.length];
    return { id: `${s.id}-${i}`, src: s.src, preview: s.preview, pre: +(0.95 - i * 0.04 + (Math.random() - 0.5) * 0.05).toFixed(3) };
  });
  yield { event: "rerank.in", data: { count: inCount, candidates: cands } };
  for (let i = 0; i < inCount; i += 4) {
    await sleep(jitter(30));
    yield { event: "rerank.progress", data: { processed: Math.min(i + 4, inCount), total: inCount } };
  }
  const scores: Record<string, number> = {};
  cands.forEach(c => { scores[c.id] = +(c.pre + (Math.random() - 0.35) * 0.4).toFixed(3); });
  const ranked = [...cands].map(c => ({ ...c, post: scores[c.id] })).sort((a, b) => (b.post ?? 0) - (a.post ?? 0));
  const kept = ranked.slice(0, 5).map(c => cands.findIndex(x => x.id === c.id));
  yield { event: "rerank.out", data: { latency_ms: jitter(90), kept, scores } };

  // ── context assemble ──
  yield { event: "stage.start", data: { stage: "context" } };
  await sleep(jitter(40, 0.4));
  const blocks: ContextBlock[] = kept.slice(0, 5).map((idx, i) => {
    const c = cands[idx];
    return {
      cid: i + 1,
      src: c.src,
      body: c.preview,
      tokens: 280 + Math.floor(Math.random() * 220),
      origin: ((i % 5) + 1) as 1 | 2 | 3 | 4 | 5,
    };
  });
  const ctxTok = blocks.reduce((s, b) => s + b.tokens, 0);
  const budget = [
    { k: "system",   tokens: 214,        color: "var(--c-transform)" },
    { k: "memory",   tokens: 1041,       color: "var(--c-embed)" },
    { k: "context",  tokens: ctxTok,     color: "var(--c-context)" },
    { k: "user",     tokens: Math.max(20, query.length / 3 | 0), color: "var(--c-vector)" },
  ];
  yield { event: "context.assemble", data: { total_tokens: budget.reduce((s, b) => s + b.tokens, 0), budget, blocks } };

  // ── generate streaming ──
  yield { event: "stage.start", data: { stage: "generate" } };
  yield { event: "generate.start", data: { model: "mock-llm", system_tokens: 214 } };
  const answer = ANSWER_TEMPLATES[Math.floor(Math.random() * ANSWER_TEMPLATES.length)];
  // emit citation events first (server would interleave, but UI doesn't mind)
  for (let i = 0; i < 5; i++) {
    yield {
      event: "generate.cite",
      data: {
        cid: i + 1,
        src: blocks[i % blocks.length].src,
        preview: blocks[i % blocks.length].body,
        origin: ((i % 5) + 1) as 1 | 2 | 3 | 4 | 5,
      },
    };
  }
  const words = answer.split(/(\s+)/);
  for (const w of words) {
    await sleep(jitter(28, 0.6));
    yield { event: "generate.delta", data: { delta: w } };
  }
  await sleep(jitter(60));
  yield {
    event: "generate.done",
    data: {
      tokens_in: 1500 + Math.floor(Math.random() * 400),
      tokens_out: words.length * 1.3 | 0,
      latency_ms: jitter(1200),
      cost_usd: +(0.004 + Math.random() * 0.012).toFixed(4),
      metrics: {
        mrr: +(0.78 + Math.random() * 0.18).toFixed(2),
        faithfulness: +(0.85 + Math.random() * 0.12).toFixed(2),
        context_precision: +(0.82 + Math.random() * 0.14).toFixed(2),
      },
    },
  };
  yield { event: "turn.end", data: { total_latency_ms: jitter(2200) } };
}

function buildFused(bm: RetrievalHit[], vec: RetrievalHit[]): FusedHit[] {
  const k = 60;
  const bmRank = new Map(bm.map((h, i) => [h.src, i + 1]));
  const vcRank = new Map(vec.map((h, i) => [h.src, i + 1]));
  const all = new Set<string>([...bmRank.keys(), ...vcRank.keys()]);
  const fused: FusedHit[] = [];
  all.forEach(src => {
    const br = bmRank.get(src) ?? null;
    const vr = vcRank.get(src) ?? null;
    const rrf =
      (br ? 1 / (k + br) : 0) +
      (vr ? 1 / (k + vr) : 0);
    fused.push({
      id: src,
      src,
      bm25_rank: br,
      vec_rank: vr,
      rrf: +rrf.toFixed(4),
    });
  });
  return fused.sort((a, b) => b.rrf - a.rrf).slice(0, 8);
}
