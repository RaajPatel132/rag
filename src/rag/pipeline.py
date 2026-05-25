"""
Stage-by-stage retrieval primitives consumed by the SSE chat endpoint.

These wrap the lower-level CRUD calls and return *scored* results so the
frontend's pipeline theater can show real numbers (BM25 ts_rank, cosine
similarity, RRF, cross-encoder scores) rather than placeholders.
"""

from __future__ import annotations

import os
from typing import Optional

from langchain_openai import OpenAIEmbeddings

from src.db.crud import bm25_search_scored, similarity_search_scored
from src.db.model import Document


# ─────────────────────────────────────────────────────────
# Embedding (cached per process)
# ─────────────────────────────────────────────────────────
_embedder: Optional[OpenAIEmbeddings] = None


def _get_embedder() -> OpenAIEmbeddings:
    global _embedder
    if _embedder is None:
        _embedder = OpenAIEmbeddings(
            model=os.getenv("EMBEDDING_MODEL", "text-embedding-3-small"),
            openai_api_key=os.getenv("OPENAI_API_KEY"),
        )
    return _embedder


def embed_query(text: str) -> list[float]:
    return _get_embedder().embed_query(text)


# ─────────────────────────────────────────────────────────
# Scored retrievers
# ─────────────────────────────────────────────────────────
def bm25(query: str, top_k: int = 10) -> list[tuple[Document, float]]:
    """Sparse retrieval — returns [(doc, ts_rank), ...] best-first."""
    return bm25_search_scored(query, top_k)


def dense(query_or_embedding: str | list[float], top_k: int = 10) -> list[tuple[Document, float]]:
    """Dense retrieval — returns [(doc, cosine_similarity), ...] best-first.

    Accepts either a string (embedded here) or a pre-computed vector
    (useful when you've already embedded a HyDE expansion).
    """
    vec = (
        query_or_embedding
        if isinstance(query_or_embedding, list)
        else embed_query(query_or_embedding)
    )
    return similarity_search_scored(vec, top_k)


# ─────────────────────────────────────────────────────────
# Reciprocal Rank Fusion
# ─────────────────────────────────────────────────────────
class FusedHit:
    """One row of the fused result — mirrors the SSE payload shape."""

    __slots__ = ("doc", "bm25_rank", "vec_rank", "rrf")

    def __init__(
        self,
        doc: Document,
        bm25_rank: Optional[int],
        vec_rank: Optional[int],
        rrf: float,
    ) -> None:
        self.doc = doc
        self.bm25_rank = bm25_rank
        self.vec_rank = vec_rank
        self.rrf = rrf


def _doc_key(doc: Document) -> str:
    """Stable identity for a chunk row — (document_id, page_number) since the
    schema doesn't expose the chunk's primary key on Document."""
    return f"{doc.document_id}::{doc.page_number}"


def fuse_rrf(
    bm: list[tuple[Document, float]],
    vec: list[tuple[Document, float]],
    *,
    k: int = 60,
    top_k: int = 20,
) -> list[FusedHit]:
    """Combine two ranked lists via Reciprocal Rank Fusion.

    Documents present in only one list still receive a partial RRF score.
    """
    bm_rank: dict[str, int] = {_doc_key(d): i + 1 for i, (d, _) in enumerate(bm)}
    vec_rank: dict[str, int] = {_doc_key(d): i + 1 for i, (d, _) in enumerate(vec)}
    docs: dict[str, Document] = {}
    for d, _ in bm:
        docs.setdefault(_doc_key(d), d)
    for d, _ in vec:
        docs.setdefault(_doc_key(d), d)

    fused: list[FusedHit] = []
    for key, doc in docs.items():
        br = bm_rank.get(key)
        vr = vec_rank.get(key)
        score = (1 / (k + br) if br else 0.0) + (1 / (k + vr) if vr else 0.0)
        fused.append(FusedHit(doc=doc, bm25_rank=br, vec_rank=vr, rrf=round(score, 6)))

    fused.sort(key=lambda h: h.rrf, reverse=True)
    return fused[:top_k]


# ─────────────────────────────────────────────────────────
# Rerank (Cohere cross-encoder) with scores
# ─────────────────────────────────────────────────────────
def rerank_scored(
    query: str,
    docs: list[Document],
    *,
    top_k: int = 5,
) -> list[tuple[Document, float, int]]:
    """Cross-encoder rerank.

    Returns [(doc, relevance_score, original_index), ...] best-first,
    keeping at most `top_k` items.

    Falls back to identity ordering if the Cohere client errors — the
    pipeline must not hard-fail just because rerank is offline.
    """
    if not docs:
        return []
    try:
        import cohere  # type: ignore
        client = cohere.Client(os.getenv("COHERE_API_KEY"))
        resp = client.rerank(
            model=os.getenv("RERANK_MODEL", "rerank-english-v3.0"),
            query=query,
            documents=[d.content for d in docs],
            top_n=min(top_k, len(docs)),
        )
        ranked: list[tuple[Document, float, int]] = []
        for r in resp.results:
            idx = r.index
            ranked.append((docs[idx], float(r.relevance_score), idx))
        return ranked
    except Exception as e:
        print(f"[rerank] cohere failed, falling back to identity order: {e}")
        # Best-effort fallback — keep input order, attenuate scores by position.
        return [(d, max(0.0, 1.0 - i * 0.05), i) for i, d in enumerate(docs[:top_k])]
