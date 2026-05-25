import type { StageKey } from "./types";

export type StageMeta = {
  key: StageKey;
  num: string;
  label: string;
  color: string;   // css var reference
};

// The seven theater-visible stages (embed is collapsed into vector for UX).
export const STAGES: StageMeta[] = [
  { key: "transform", num: "01", label: "Rewrite",  color: "var(--c-transform)" },
  { key: "bm25",      num: "02", label: "BM25",     color: "var(--c-bm25)" },
  { key: "vector",    num: "03", label: "Dense",    color: "var(--c-vector)" },
  { key: "fuse",      num: "04", label: "Fuse",     color: "var(--c-fuse)" },
  { key: "rerank",    num: "05", label: "Rerank",   color: "var(--c-rerank)" },
  { key: "context",   num: "06", label: "Context",  color: "var(--c-context)" },
  { key: "generate",  num: "07", label: "Generate", color: "var(--c-generate)" },
];

export const STAGE_BY: Record<StageKey, StageMeta | undefined> = Object.fromEntries(
  STAGES.map(s => [s.key, s])
) as Record<StageKey, StageMeta>;
