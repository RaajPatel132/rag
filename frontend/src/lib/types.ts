// ─────────────────────────────────────────────────────────
// Domain types — mirrors the SSE event payloads from the API.
// ─────────────────────────────────────────────────────────

export type Role = "user" | "assistant";

export type Citation = {
  cid: number;
  src: string;       // "2104.08663 · p.12"
  preview: string;
  origin: 1 | 2 | 3 | 4 | 5; // which stage/path color
};

export type RetrievalHit = {
  id: string;
  src: string;       // "2104.08663 · p.12"
  preview: string;
  score: number;
};

export type FusedHit = {
  id: string;
  src: string;
  bm25_rank: number | null;
  vec_rank:  number | null;
  rrf: number;
};

export type RerankCandidate = {
  id: string;
  src: string;
  preview: string;
  pre: number;
  post?: number;
  kept?: boolean;
};

export type ContextBlock = {
  cid: number;
  src: string;
  body: string;
  tokens: number;
  origin: 1 | 2 | 3 | 4 | 5;
};

export type StageKey =
  | "transform" | "embed" | "bm25" | "vector"
  | "fuse" | "rerank" | "context" | "generate";

export type StageStatus = "pending" | "active" | "done" | "error";

export type StageState = {
  status: StageStatus;
  latencyMs?: number;
};

export type Trace = {
  // per-stage running state
  stages: Record<StageKey, StageState>;
  // payloads as they arrive
  transform?: {
    original: string;
    standalone?: string;   // server-rewritten self-contained question
    hyde?: string;
    subQueries: string[];
  };
  bm25?:     { latencyMs: number; results: RetrievalHit[] };
  vector?:   { latencyMs: number; results: RetrievalHit[] };
  fuse?:     { latencyMs: number; k: number; results: FusedHit[] };
  rerank?:   { latencyMs?: number; in: number; candidates: RerankCandidate[]; kept: number[] };
  context?:  { totalTokens: number; budget: { k: string; tokens: number; color: string }[]; blocks: ContextBlock[] };
  generate?: {
    text: string;
    model?: string;       // server-reported model id from generate.start
    tokensIn?: number;
    tokensOut?: number;
    latencyMs?: number;
    costUsd?: number;
    citations: Citation[];
    metrics?: { mrr: number; faithfulness: number; contextPrecision: number };
  };
  totalLatencyMs?: number;
  error?: { stage: string; message: string };
};

export type Message = {
  id: string;
  role: Role;
  content: string;
  ts: number;
  trace?: Trace; // assistant-only
};

export type Chat = {
  id: string;
  title: string;
  createdAt: number;
  preview: string;
  messages: Message[];
  totals: { turns: number; tokens: number };
  /** True once /chats/:id has been loaded with full history. */
  hydrated?: boolean;
};

// ─── Corpus ────────────────────────────────────────────────
export type Document = {
  document_id:   string;
  document_name: string;
  /** Server currently returns a string preview here. */
  content?: string;
  page_number?: number;
};
