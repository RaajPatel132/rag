from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from src.agent.agent import chat as agent_chat
from src.agent.llm_provider import LLMProvider
from src.agent.memory import count_tokens, memory, update_summary
from src.db.connect import check_db_connection, close_pool, init_db
from src.db.crud import (
    chat_exists,
    create_chat,
    delete_chat,
    delete_document,
    document_exists,
    get_all_chats,
    get_all_documents,
    get_chat,
    get_document_chunks_by_id,
    get_document_full,
    insert_document,
    insert_document_chunk,
    insert_messages_batch,
    list_chats_with_aggregates,
    list_document_centroids,
    similarity_search_scored,
    update_chat,
)
from src.db.model import ChatMessage, Document as DBDocument
from src.rag.ingest import chunk_document, embeddings as openai_embeddings, ingest_document
from src.rag.parser import parse_document
from src.rag.pipeline import (
    bm25 as pipeline_bm25,
    dense as pipeline_dense,
    embed_query,
    fuse_rrf,
    rerank_scored,
)

import logging

logger = logging.getLogger(__name__)


# ── App lifecycle ─────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize DB tables on startup, close the connection pool on shutdown."""
    try:
        init_db()
        yield
    except Exception as e:
        logger.critical(f"Startup failed: {e}")
        raise
    finally:
        close_pool()

app = FastAPI(lifespan=lifespan)


# ── Health ────────────────────────────────────────────────────────────────────

@app.get("/health", status_code=status.HTTP_200_OK)
async def health_check():
    """Returns 200 if the API and database are reachable, 503 otherwise."""
    if not check_db_connection():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"status": False, "database": False},
        )
    return {"status": True, "database": True}


# ── Documents ─────────────────────────────────────────────────────────────────

@app.post("/ingest", status_code=status.HTTP_201_CREATED)
async def ingest(file: UploadFile):
    """Parse and ingest an uploaded document into the vector store."""
    if not file.filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File name missing.",
        )
    try:
        async with file:
            content = parse_document(file.file, file.filename)
            if not content:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Failed to extract meaningful text from document.",
                )
            ingest_document(content, file.filename, file.filename)
        return {"status": True, "message": f"'{file.filename}' ingested successfully."}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Ingestion failure for {file.filename}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Document processing failed.",
        )


@app.get("/documents", status_code=status.HTTP_200_OK)
async def list_documents():
    """Return all ingested documents."""
    try:
        return {"status": True, "documents": get_all_documents()}
    except Exception as e:
        logger.error(f"Failed to list documents: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch documents.",
        )


@app.delete("/documents/{document_id}", status_code=status.HTTP_200_OK)
async def remove_document(document_id: str):
    """Delete a document — both its chunks and its full-text row."""
    # Check pdf_documents (canonical PK record), not the chunks table, so
    # orphaned rows from a prior partial delete can still be cleaned up.
    if not document_exists(document_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Document '{document_id}' not found.",
        )
    try:
        delete_document(document_id)
        return {"status": True, "message": f"Document '{document_id}' deleted."}
    except Exception as e:
        logger.error(f"Failed to delete document {document_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to delete document.",
        )


# ── Chats ─────────────────────────────────────────────────────────────────────

@app.get("/chats", status_code=status.HTTP_200_OK)
async def list_chats():
    """Return all chat sessions (without full message history)."""
    try:
        return {"status": True, "chats": get_all_chats()}
    except Exception as e:
        logger.error(f"Failed to list chats: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch chats.",
        )


@app.get("/chats/{chat_id}", status_code=status.HTTP_200_OK)
async def get_chat_detail(chat_id: int):
    """Return a single chat with its full message history."""
    chat = get_chat(chat_id)
    if not chat:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Chat {chat_id} not found.",
        )
    return {"status": True, "chat": chat}


class RenameChatRequest(BaseModel):
    title: str


@app.patch("/chats/{chat_id}", status_code=status.HTTP_200_OK)
async def rename_chat(chat_id: int, request: RenameChatRequest):
    """Rename a chat session."""
    if not get_chat(chat_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Chat {chat_id} not found.",
        )
    try:
        update_chat(chat_id, request.title)
        return {"status": True, "message": f"Chat {chat_id} renamed to '{request.title}'."}
    except Exception as e:
        logger.error(f"Failed to rename chat {chat_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to rename chat.",
        )


@app.delete("/chats/{chat_id}", status_code=status.HTTP_200_OK)
async def remove_chat(chat_id: int):
    """Delete a chat and all its messages (cascade)."""
    if not get_chat(chat_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Chat {chat_id} not found.",
        )
    try:
        delete_chat(chat_id)
        return {"status": True, "message": f"Chat {chat_id} deleted."}
    except Exception as e:
        logger.error(f"Failed to delete chat {chat_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to delete chat.",
        )


# ── Agent ─────────────────────────────────────────────────────────────────────

class ChatRequest(BaseModel):
    chat_id: int | None = None
    message: str


@app.post("/chat", status_code=status.HTTP_200_OK)
async def chat_endpoint(request: ChatRequest):
    """Send a message. Pass chat_id to continue a session, omit to start a new one."""
    try:
        chat_id, response = agent_chat(request.chat_id, request.message)
        return {"status": True, "chat_id": chat_id, "response": response}
    except Exception as e:
        logger.error(f"Chat processing failed: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Chat processing failed.",
        )


# ══════════════════════════════════════════════════════════════════════════════
#
#  /v1 API — surface required by the React audit console (`frontend/`).
#
#  Minimal set: chats CRUD + the streaming chat turn. Ingestion already has a
#  single entrypoint above (POST /ingest); querying already has POST /chat.
#  These v1 routes only add what the new frontend specifically needs.
#
# ══════════════════════════════════════════════════════════════════════════════

import json
import os
import time


def _sse(event: str, data: dict) -> str:
    """Serialize a single SSE frame.

    Usage inside an async generator:
        yield _sse("turn.start", {"turn_id": "...", "ts": ...})
    """
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


# ─────────────────────────────────────────────────────────────────────────────
# §-1.  CONFIG — runtime models the server is actually using.
#
#  The frontend reads this once on boot and surfaces it in the chat header,
#  assistant message labels, and the generate-stage subtitle. Avoids drift
#  between what the backend runs (env vars) and what the UI displays.
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/v1/config", status_code=status.HTTP_200_OK)
async def v1_get_config():
    """Return the runtime model/embedding/rerank configuration.

    Values are read from env at request time so a restart isn't needed when
    the operator flips OPENAI keys or model identifiers.
    """
    return {
        "status": True,
        "config": {
            "llm": {
                "provider":     "openai",
                "model":        os.getenv("GENERATION_MODEL", "gpt-4o"),
                "backup_model": os.getenv("BACKUP_GENERATION_MODEL", "gpt-4o-mini"),
            },
            "embedding": {
                "provider": "openai",
                "model":    os.getenv("EMBEDDING_MODEL", "text-embedding-3-small"),
                "dim":      int(os.getenv("EMBEDDING_DIM", "1536")),
            },
            "rerank": {
                "provider": "cohere",
                "model":    os.getenv("RERANK_MODEL", "rerank-english-v3.0"),
            },
        },
    }


# ─────────────────────────────────────────────────────────────────────────────
# § 0.  DOCUMENT DETAIL — full rendering payload for the corpus detail panel
# ─────────────────────────────────────────────────────────────────────────────

def _doc_detail(document_id: str) -> dict | None:
    """Heavy in-process computation: chunk preview, embedding norm stats,
    histogram, top-5 corpus neighbours via centroid cosine."""
    import math

    full = get_document_full(document_id)
    if full is None:
        return None

    chunks = full["chunks"]
    content: str = full["content"]

    # ── chunk-level: token estimate (~chars/4) + L2 norm ──
    chunk_rows: list[dict] = []
    norms: list[float] = []
    centroid: list[float] | None = None
    dim = 0

    for ch in chunks:
        emb = ch["embedding"]
        # pgvector returns either a list[float] or numpy array — handle both
        if emb is not None and hasattr(emb, "tolist"):
            emb = emb.tolist()
        n = 0.0
        if emb:
            n = math.sqrt(sum(v * v for v in emb))
            if centroid is None:
                centroid = list(emb)
                dim = len(emb)
            else:
                for i in range(min(len(centroid), len(emb))):
                    centroid[i] += emb[i]
        norms.append(n)
        chunk_rows.append({
            "id":          ch["id"],
            "page":        ch["page_number"],
            "preview":     (ch["content"] or "")[:280],
            "tokens":      max(1, len(ch["content"] or "") // 4),
            "characters":  len(ch["content"] or ""),
            "norm":        round(n, 4),
        })
    if centroid is not None and len(chunks) > 0:
        centroid = [v / len(chunks) for v in centroid]

    # ── embedding norm stats ──
    norm_stats = {"mean": 0.0, "std": 0.0, "min": 0.0, "max": 0.0}
    histogram: list[int] = [0] * 24
    if norms:
        mn, mx = min(norms), max(norms)
        avg = sum(norms) / len(norms)
        var = sum((n - avg) ** 2 for n in norms) / len(norms)
        norm_stats = {
            "mean": round(avg, 4),
            "std":  round(math.sqrt(var), 4),
            "min":  round(mn, 4),
            "max":  round(mx, 4),
        }
        bins = 24
        if mx > mn:
            for n in norms:
                idx = min(bins - 1, int((n - mn) / (mx - mn) * bins))
                histogram[idx] += 1
        else:
            histogram[0] = len(norms)

    # ── neighbours via centroid cosine ──
    neighbours: list[dict] = []
    if centroid is not None:
        others = list_document_centroids(exclude_id=document_id)
        for o in others:
            other_centroid = o.get("centroid")
            if other_centroid is None and "_embs" in o:
                embs = [e.tolist() if hasattr(e, "tolist") else e for e in o["_embs"]]
                if not embs:
                    continue
                d_other = len(embs[0])
                sums = [0.0] * d_other
                for e in embs:
                    for i in range(d_other):
                        sums[i] += e[i]
                other_centroid = [s / len(embs) for s in sums]
            if other_centroid is None:
                continue
            if hasattr(other_centroid, "tolist"):
                other_centroid = other_centroid.tolist()
            # cosine
            d_ = min(len(centroid), len(other_centroid))
            dot = sum(centroid[i] * other_centroid[i] for i in range(d_))
            na = math.sqrt(sum(v * v for v in centroid))
            nb = math.sqrt(sum(v * v for v in other_centroid))
            cos = (dot / (na * nb)) if na > 0 and nb > 0 else 0.0
            neighbours.append({
                "document_id":   o["document_id"],
                "document_name": o["document_name"],
                "cosine":        round(cos, 4),
            })
        neighbours.sort(key=lambda r: r["cosine"], reverse=True)
        neighbours = neighbours[:5]

    return {
        "document_id":   full["document_id"],
        "document_name": full["document_name"],
        "characters":    len(content),
        "tokens":        max(1, len(content) // 4),
        "chunks":        len(chunks),
        "embedding": {
            "model":      os.getenv("EMBEDDING_MODEL", "text-embedding-3-small"),
            "dim":        dim,
            "norm_stats": norm_stats,
            "histogram":  histogram,
        },
        "neighbours":   neighbours,
        "chunks_list":  chunk_rows,
        "content":      content,
    }


@app.get("/v1/documents/{document_id}", status_code=status.HTTP_200_OK)
async def v1_get_document(document_id: str):
    """Full document detail used by the corpus detail panel.

    Returns embedding distribution stats, a 24-bin norm histogram, per-chunk
    previews with their L2 norm, top-5 nearest documents by centroid cosine,
    and the full markdown body of the paper.
    """
    try:
        detail = await asyncio.to_thread(_doc_detail, document_id)
    except Exception as e:
        logger.exception("doc detail failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to load document: {e}",
        )
    if detail is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Document '{document_id}' not found.",
        )
    return {"status": True, "document": detail}


@app.get("/v1/chats", status_code=status.HTTP_200_OK)
async def v1_list_chats():
    """List sessions for the right-rail UI.

    Per row:
        {
          "id":         int,
          "title":      str,
          "created_at": iso8601,
          "preview":    str,    // last user message, truncated to ~120 chars
          "turns":      int,    // number of user messages
          "tokens":     int     // sum of token_count across all messages
        }

    Aggregates `preview` (last user message), `turns` (user-message count),
    and `tokens` (sum of token_count) in a single round-trip.
    """
    try:
        rows = await asyncio.to_thread(list_chats_with_aggregates)
        return {"status": True, "chats": rows}
    except Exception as e:
        logger.exception("v1_list_chats failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list chats: {e}",
        )


@app.get("/v1/chats/{chat_id}", status_code=status.HTTP_200_OK)
async def v1_get_chat(chat_id: int):
    """Return one chat with its full message history.

    Hidden-by-default `rag_context` system rows are kept in the response so the
    client can decide how to render them; the existing frontend filters them.
    """
    chat = await asyncio.to_thread(get_chat, chat_id)
    if not chat:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Chat {chat_id} not found.",
        )
    return {
        "status": True,
        "chat": {
            "id":         chat.id,
            "title":      chat.title,
            "created_at": chat.created_at.isoformat() if hasattr(chat.created_at, "isoformat") else chat.created_at,
            "summary":    chat.summary,
            "summary_until_message_id": chat.summary_until_message_id,
            "messages": [
                {
                    "id":          m.id,
                    "role":        m.role,
                    "content":     m.content,
                    "token_count": m.token_count,
                    "extra_info":  m.extra_info,
                }
                for m in (chat.messages or [])
            ],
        },
    }


class RenameRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)


@app.patch("/v1/chats/{chat_id}", status_code=status.HTTP_200_OK)
async def v1_rename_chat(chat_id: int, payload: RenameRequest):
    """Rename a chat session."""
    if not await asyncio.to_thread(chat_exists, chat_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Chat {chat_id} not found.",
        )
    try:
        await asyncio.to_thread(update_chat, chat_id, payload.title)
        return {"status": True, "chat_id": chat_id, "title": payload.title}
    except Exception as e:
        logger.exception("rename failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to rename chat: {e}",
        )


@app.delete("/v1/chats/{chat_id}", status_code=status.HTTP_200_OK)
async def v1_delete_chat(chat_id: int):
    """Delete a chat (cascades to messages)."""
    if not await asyncio.to_thread(chat_exists, chat_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Chat {chat_id} not found.",
        )
    try:
        await asyncio.to_thread(delete_chat, chat_id)
        return {"status": True, "chat_id": chat_id}
    except Exception as e:
        logger.exception("delete chat failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete chat: {e}",
        )


# ─────────────────────────────────────────────────────────────────────────────
# § 2.  INGEST · Arxiv (SSE)
#
#  Pulls a paper from Arxiv and streams progress as it's parsed, chunked,
#  embedded, and indexed. The new frontend dialog opens an EventSource against
#  this and animates the queue row stage-by-stage. The legacy multipart
#  POST /ingest endpoint above is unchanged — keep it around for file drops
#  once we re-add that flow.
# ─────────────────────────────────────────────────────────────────────────────

class ArxivIngestRequest(BaseModel):
    arxiv_id: str = Field(
        description="Bare arxiv id (e.g. '2005.11401') or any URL/abs/DOI form — normalise server-side.",
        examples=["2005.11401", "arxiv.org/abs/2310.11511"],
    )
    title: str | None = Field(default=None, description="Optional — override the resolved title.")


# ── arxiv helpers ───────────────────────────────────────────────────────────

import asyncio
import re
import urllib.error
import urllib.request

# Matches both new (YYMM.NNNNN, optional vN) and full-URL forms.
_ARXIV_ID_RE = re.compile(r"(\d{4}\.\d{4,5})(?:v\d+)?")

_ARXIV_PDF_URL = "https://arxiv.org/pdf/{id}.pdf"
_ARXIV_UA      = "rag-codex/0.1 (https://github.com/RaajPatel132)"

_CHUNK_SIZE_CHARS = 400
_CHUNK_OVERLAP    = 80
_EMBED_BATCH      = 64


def _normalize_arxiv_id(ref: str) -> str | None:
    """Extract a canonical arxiv id from an id, URL, or DOI reference."""
    m = _ARXIV_ID_RE.search(ref.strip())
    return m.group(1) if m else None


def _download_arxiv_pdf(arxiv_id: str, timeout: float = 30.0) -> bytes:
    """Blocking download of the PDF for `arxiv_id`. Call via asyncio.to_thread."""
    req = urllib.request.Request(
        _ARXIV_PDF_URL.format(id=arxiv_id),
        headers={"User-Agent": _ARXIV_UA},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _pdf_page_count(pdf_bytes: bytes) -> int:
    """Page count via pymupdf (already a transitive dep of pymupdf4llm)."""
    try:
        import pymupdf  # type: ignore
        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        try:
            return int(doc.page_count)
        finally:
            doc.close()
    except Exception:
        return 0


def _pdf_to_markdown(pdf_bytes: bytes) -> str:
    """Markdown extraction via pymupdf4llm.

    pymupdf4llm expects a pymupdf.Document (or a filename) — raw bytes are
    rejected as "bad filename", so we open the stream first.
    """
    import pymupdf  # type: ignore
    import pymupdf4llm  # type: ignore
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        return pymupdf4llm.to_markdown(doc=doc)
    finally:
        doc.close()


def _count_tokens(text: str) -> int:
    """Token count for the embedding model — falls back to cl100k_base."""
    try:
        import tiktoken  # type: ignore
        try:
            enc = tiktoken.encoding_for_model("text-embedding-3-small")
        except KeyError:
            enc = tiktoken.get_encoding("cl100k_base")
        return len(enc.encode(text, disallowed_special=()))
    except Exception:
        # Rough fallback — ~4 chars per token.
        return max(1, len(text) // 4)


@app.post("/v1/ingest/arxiv")
async def v1_ingest_arxiv(payload: ArxivIngestRequest):
    """Fetch + parse + chunk + embed + index an Arxiv paper, streaming the
    pipeline as SSE.

    Event taxonomy:

        ingest.start     { paper_id, title, ts }
        download.done    { bytes, pages, latency_ms }
        parse.done       { pages, tokens, latency_ms }
        chunk.done       { chunks, chunk_size, overlap, latency_ms }
        embed.progress   { processed, total }       // one per batch
        embed.done       { latency_ms }
        index.done       { latency_ms }
        complete         { doc_id, total_latency_ms }

    Terminal error:
        error            { stage, message }
    """
    arxiv_id = _normalize_arxiv_id(payload.arxiv_id)
    if not arxiv_id:
        # 400 before the stream starts — easier for the client to surface.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Could not parse an arxiv id from '{payload.arxiv_id}'.",
        )

    async def event_stream():
        t0 = time.time()
        title = payload.title or arxiv_id

        yield _sse("ingest.start", {
            "paper_id": arxiv_id,
            "title":    title,
            "ts":       int(t0 * 1000),
        })

        # ── conflict check ──
        # pdf_documents is the canonical "this paper is ingested" record (the
        # document_id column is its PK). We use document_exists so an orphaned
        # pdf_documents row (chunks deleted but full-text row left behind)
        # is correctly reported instead of crashing later on the PK insert.
        try:
            exists = await asyncio.to_thread(document_exists, arxiv_id)
        except Exception as e:
            logger.exception("conflict check failed")
            yield _sse("error", {"stage": "download", "message": f"db check failed: {e}"})
            return
        if exists:
            yield _sse("error", {
                "stage": "download",
                "message": f"document '{arxiv_id}' is already ingested",
            })
            return

        # ── 1. download ──
        td = time.time()
        try:
            pdf_bytes = await asyncio.to_thread(_download_arxiv_pdf, arxiv_id)
        except urllib.error.HTTPError as e:
            yield _sse("error", {
                "stage": "download",
                "message": f"arxiv {e.code} · {e.reason}",
            })
            return
        except Exception as e:
            logger.exception("arxiv download failed")
            yield _sse("error", {"stage": "download", "message": f"download failed: {e}"})
            return

        page_count = await asyncio.to_thread(_pdf_page_count, pdf_bytes)
        yield _sse("download.done", {
            "bytes":      len(pdf_bytes),
            "pages":      page_count,
            "latency_ms": int((time.time() - td) * 1000),
        })

        # ── 2. parse ──
        tp = time.time()
        try:
            text = await asyncio.to_thread(_pdf_to_markdown, pdf_bytes)
        except Exception as e:
            logger.exception("pdf parse failed")
            yield _sse("error", {"stage": "parse", "message": f"parse failed: {e}"})
            return
        if not text or not text.strip():
            yield _sse("error", {
                "stage": "parse",
                "message": "no extractable text in document",
            })
            return

        tokens_total = await asyncio.to_thread(_count_tokens, text)
        yield _sse("parse.done", {
            "pages":      page_count,
            "tokens":     tokens_total,
            "latency_ms": int((time.time() - tp) * 1000),
        })

        # ── 3. chunk ──
        tc = time.time()
        chunks: list[str] = await asyncio.to_thread(
            chunk_document, text, _CHUNK_SIZE_CHARS, _CHUNK_OVERLAP,
        )
        chunks = [c for c in chunks if c.strip()]
        if not chunks:
            yield _sse("error", {"stage": "chunk", "message": "splitter produced 0 chunks"})
            return
        yield _sse("chunk.done", {
            "chunks":     len(chunks),
            "chunk_size": _CHUNK_SIZE_CHARS,
            "overlap":    _CHUNK_OVERLAP,
            "latency_ms": int((time.time() - tc) * 1000),
        })

        # ── 4. embed (batched) ──
        te = time.time()
        try:
            embedder = await asyncio.to_thread(openai_embeddings)
        except Exception as e:
            logger.exception("embedder init failed")
            yield _sse("error", {"stage": "embed", "message": f"embedder init failed: {e}"})
            return

        all_vectors: list[list[float]] = []
        for i in range(0, len(chunks), _EMBED_BATCH):
            batch = chunks[i:i + _EMBED_BATCH]
            try:
                vectors = await asyncio.to_thread(embedder.embed_documents, batch)
            except Exception as e:
                logger.exception("embed batch failed")
                yield _sse("error", {
                    "stage": "embed",
                    "message": f"embed failed at chunk {i}: {e}",
                })
                return
            all_vectors.extend(vectors)
            yield _sse("embed.progress", {
                "processed": len(all_vectors),
                "total":     len(chunks),
            })
        yield _sse("embed.done", {"latency_ms": int((time.time() - te) * 1000)})

        # ── 5. index (chunks + the full markdown row) ──
        ti = time.time()

        def _write_all() -> None:
            for n, (chunk_text, vec) in enumerate(zip(chunks, all_vectors)):
                insert_document_chunk(DBDocument(
                    content=chunk_text,
                    embedding=vec,
                    document_id=arxiv_id,
                    document_name=title,
                    page_number=n,
                ))
            insert_document(text, arxiv_id, title)

        try:
            await asyncio.to_thread(_write_all)
        except Exception as e:
            logger.exception("index write failed")
            yield _sse("error", {"stage": "index", "message": f"index failed: {e}"})
            return
        yield _sse("index.done", {"latency_ms": int((time.time() - ti) * 1000)})

        # ── done ──
        yield _sse("complete", {
            "doc_id":           arxiv_id,
            "total_latency_ms": int((time.time() - t0) * 1000),
        })

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control":     "no-cache",
            "X-Accel-Buffering": "no",
            "Connection":        "keep-alive",
        },
    )


# ─────────────────────────────────────────────────────────────────────────────
# § 3.  CHAT TURN — SSE STREAM
#
#  Single endpoint, one stream per turn. The frontend reads named events and
#  paints the pipeline theater frame-by-frame. Event taxonomy is documented
#  in frontend/README.md — keep this implementation in sync with that.
# ─────────────────────────────────────────────────────────────────────────────

class TurnRequest(BaseModel):
    chat_id: int | None = None
    message: str


@app.post("/v1/chat")
async def v1_chat_stream(payload: TurnRequest):
    """Stream a chat turn over SSE.

    Event order (each event MUST be flushed immediately):

        turn.start       { turn_id, chat_id, ts }
        stage.start      { stage: "transform" }
        query.transform  { original, hyde, sub_queries, latency_ms }

        stage.start      { stage: "bm25" }
        retrieve.bm25    { latency_ms, results: [{id, src, preview, score}, ...] }

        stage.start      { stage: "vector" }
        retrieve.vector  { latency_ms, results: [{id, src, preview, score}, ...] }

        stage.start      { stage: "fuse" }
        retrieve.fuse    { latency_ms, k: 60, results: [{id, src, bm25_rank, vec_rank, rrf}, ...] }

        stage.start      { stage: "rerank" }
        rerank.in        { count, candidates: [{id, src, preview, pre}, ...] }
        rerank.out       { latency_ms, kept: [int], scores: { [id]: float } }

        stage.start      { stage: "context" }
        context.assemble { total_tokens, budget: [{k, tokens, color}, ...],
                           blocks:  [{cid, src, body, tokens, origin}, ...] }

        stage.start      { stage: "generate" }
        generate.start   { model, system_tokens }
        generate.cite    { cid, src, preview, origin }   // 1..N citations
        generate.delta   { delta }                       // many — token stream
        generate.done    { tokens_in, tokens_out, latency_ms, cost_usd,
                           metrics: { mrr, faithfulness, context_precision } }

        turn.end         { total_latency_ms }

    Error path (terminal):
        error            { stage, message }

    Each stage runs in-thread (sync libs wrapped via asyncio.to_thread) so the
    event loop can keep flushing frames.
    """

    # tuneable knobs — could be lifted into TurnRequest later
    TOP_K_RETRIEVE  = 10
    TOP_K_FUSE      = 20
    TOP_K_KEEP      = 5
    RRF_K           = 60
    TEMPERATURE     = 0.2

    # GPT-4o pricing (per 1M tokens) — used for cost telemetry
    PRICE_IN_PER_MTOK  = 2.50
    PRICE_OUT_PER_MTOK = 10.00

    llm = LLMProvider()

    async def event_stream():
        t0 = time.time()
        turn_id = f"t_{int(t0 * 1000)}"

        # Resolve / create chat first so the turn.start frame carries a real id.
        chat_id: int
        if payload.chat_id is None:
            try:
                chat_id = await asyncio.to_thread(create_chat, _auto_title(payload.message))
            except Exception as e:
                logger.exception("create_chat failed")
                yield _sse("error", {"stage": "transform", "message": f"create_chat: {e}"})
                return
        else:
            if not await asyncio.to_thread(chat_exists, payload.chat_id):
                yield _sse("error", {"stage": "transform", "message": f"chat {payload.chat_id} not found"})
                return
            chat_id = payload.chat_id

        yield _sse("turn.start", {
            "turn_id": turn_id,
            "chat_id": chat_id,
            "ts":      int(t0 * 1000),
        })

        # ── pre-transform — load conversation memory so the reformulator
        #    can resolve follow-ups ("yes please", "tell me more") against
        #    what was actually discussed.
        try:
            summary, prior = await asyncio.to_thread(memory, chat_id)
        except Exception as e:
            logger.warning("memory load failed: %s", e)
            summary, prior = "", []

        # Build a history view the reformulator can consume — drop the
        # rag_context system messages so they don't pollute the resolution.
        history_for_rewrite: list[dict] = [
            {"role": m.role, "content": m.content}
            for m in (prior or [])
            if not (m.extra_info and m.extra_info.get("type") == "rag_context")
        ]

        # ── stage 01 — query transform (standalone + HyDE + sub-queries) ──
        #
        # Step 1: rewrite the latest message as a self-contained question.
        # Step 2: feed that standalone query to HyDE + sub-queries in parallel.
        # All three LLM calls are capped with a hard timeout so the stream
        # stays alive if OpenAI is slow.
        yield _sse("stage.start", {"stage": "transform"})
        tt = time.time()
        standalone_q = payload.message
        hyde_text = ""
        sub_qs: list[str] = []
        try:
            # 1. standalone reformulation (sequential — needed before HyDE)
            if history_for_rewrite or summary:
                standalone_q = await asyncio.wait_for(
                    asyncio.to_thread(
                        llm.standalone, payload.message, history_for_rewrite, summary,
                    ),
                    timeout=float(os.getenv("STANDALONE_TIMEOUT", "8")),
                )
                standalone_q = (standalone_q or payload.message).strip() or payload.message
            # 2. HyDE + sub-queries in parallel, using the resolved query
            results = await asyncio.wait_for(
                asyncio.gather(
                    asyncio.to_thread(llm.hyde, standalone_q),
                    asyncio.to_thread(llm.subqueries, standalone_q, 3),
                    return_exceptions=True,
                ),
                timeout=float(os.getenv("TRANSFORM_TIMEOUT", "15")),
            )
            if not isinstance(results[0], Exception):
                hyde_text = results[0]
            else:
                logger.warning("hyde failed: %s", results[0])
            if not isinstance(results[1], Exception):
                sub_qs = results[1]
            else:
                logger.warning("subqueries failed: %s", results[1])
        except asyncio.TimeoutError:
            logger.warning("transform timed out — proceeding with %s", standalone_q[:80])
        except Exception as e:
            logger.warning("transform failed: %s", e)
        yield _sse("query.transform", {
            "original":    payload.message,
            "standalone":  standalone_q,
            "hyde":        hyde_text,
            "sub_queries": sub_qs,
            "latency_ms":  int((time.time() - tt) * 1000),
        })

        # ── stages 02 + 03 — bm25 + dense (in parallel) ──
        # Both retrievers operate on the *standalone* query so follow-ups
        # like "yes please" hit the right chunks. Dense additionally
        # benefits from the HyDE paraphrase when available.
        yield _sse("stage.start", {"stage": "bm25"})
        yield _sse("stage.start", {"stage": "vector"})

        async def _do_bm25() -> tuple[list, int]:
            s = time.time()
            r = await asyncio.to_thread(pipeline_bm25, standalone_q, TOP_K_RETRIEVE)
            return r, int((time.time() - s) * 1000)

        async def _do_vec() -> tuple[list, int]:
            s = time.time()
            dense_query = hyde_text or standalone_q
            r = await asyncio.to_thread(pipeline_dense, dense_query, TOP_K_RETRIEVE)
            return r, int((time.time() - s) * 1000)

        try:
            (bm_results, bm_lat), (vec_results, vec_lat) = await asyncio.gather(
                _do_bm25(), _do_vec(),
            )
        except Exception as e:
            logger.exception("retrieve failed")
            yield _sse("error", {"stage": "bm25", "message": f"retrieve failed: {e}"})
            return

        yield _sse("retrieve.bm25", {
            "latency_ms": bm_lat,
            "results": [
                {
                    "id":      _doc_id(doc),
                    "src":     _src_label(doc),
                    "preview": (doc.content or "")[:240],
                    "score":   round(score, 4),
                }
                for doc, score in bm_results
            ],
        })
        yield _sse("retrieve.vector", {
            "latency_ms": vec_lat,
            "results": [
                {
                    "id":      _doc_id(doc),
                    "src":     _src_label(doc),
                    "preview": (doc.content or "")[:240],
                    "score":   round(score, 4),
                }
                for doc, score in vec_results
            ],
        })

        # ── stage 04 — RRF fuse ──
        yield _sse("stage.start", {"stage": "fuse"})
        tf = time.time()
        fused = await asyncio.to_thread(
            fuse_rrf, bm_results, vec_results, k=RRF_K, top_k=TOP_K_FUSE,
        )
        yield _sse("retrieve.fuse", {
            "latency_ms": int((time.time() - tf) * 1000),
            "k":          RRF_K,
            "results": [
                {
                    "id":        _doc_id(h.doc),
                    "src":       _src_label(h.doc),
                    "bm25_rank": h.bm25_rank,
                    "vec_rank":  h.vec_rank,
                    "rrf":       h.rrf,
                }
                for h in fused
            ],
        })

        if not fused:
            # Empty corpus / unmatched query — refuse cleanly instead of
            # streaming an error, so the user sees a sensible answer and the
            # turn is persisted.
            yield _sse("stage.start", {"stage": "context"})
            yield _sse("context.assemble", {
                "total_tokens": 0,
                "budget": [
                    {"k": "system",  "tokens": 0, "color": "var(--c-transform)"},
                    {"k": "memory",  "tokens": 0, "color": "var(--c-embed)"},
                    {"k": "context", "tokens": 0, "color": "var(--c-context)"},
                    {"k": "user",    "tokens": _approx_tokens(payload.message),
                     "color": "var(--c-vector)"},
                ],
                "blocks": [],
            })
            yield _sse("stage.start", {"stage": "generate"})
            yield _sse("generate.start", {
                "model":         llm.generation_model,
                "system_tokens": 0,
            })
            for word in _REFUSAL_TEXT.split(" "):
                yield _sse("generate.delta", {"delta": word + " "})
            yield _sse("generate.done", {
                "tokens_in":  _approx_tokens(payload.message),
                "tokens_out": _approx_tokens(_REFUSAL_TEXT),
                "latency_ms": 0,
                "cost_usd":   0.0,
                "metrics":    {"mrr": 0.0, "faithfulness": 0.0, "context_precision": 0.0},
            })
            try:
                user_msg = ChatMessage(
                    role="user", content=payload.message,
                    token_count=_approx_tokens(payload.message),
                )
                asst_msg = ChatMessage(
                    role="assistant", content=_REFUSAL_TEXT,
                    token_count=_approx_tokens(_REFUSAL_TEXT),
                    extra_info={"type": "assistant_turn", "trace": {"refused": True, "reason": "empty_corpus"}},
                )
                await asyncio.to_thread(
                    insert_messages_batch, chat_id, [user_msg, asst_msg],
                )
            except Exception as e:
                logger.exception("persist (refusal) failed: %s", e)
            yield _sse("turn.end", {
                "total_latency_ms": int((time.time() - t0) * 1000),
            })
            return

        # ── stage 05 — rerank ──
        yield _sse("stage.start", {"stage": "rerank"})
        candidates = [
            {
                "id":      _doc_id(h.doc),
                "src":     _src_label(h.doc),
                "preview": (h.doc.content or "")[:240],
                "pre":     h.rrf,
            }
            for h in fused
        ]
        yield _sse("rerank.in", {
            "count":      len(candidates),
            "candidates": candidates,
        })

        tr = time.time()
        rerank_docs = [h.doc for h in fused]
        try:
            ranked = await asyncio.to_thread(
                rerank_scored, payload.message, rerank_docs, top_k=TOP_K_KEEP,
            )
        except Exception as e:
            logger.exception("rerank failed")
            yield _sse("error", {"stage": "rerank", "message": f"rerank failed: {e}"})
            return
        rerank_lat = int((time.time() - tr) * 1000)

        # `ranked` is best-first; build kept-indices + score map in input order.
        # Cohere v3 scores can be small (1e-3 ~ 1e-1) — keep 6 decimals so the
        # UI doesn't render them all as 0.0000.
        scores: dict[str, float] = {}
        kept_indices: list[int] = []
        for doc, score, original_idx in ranked:
            scores[candidates[original_idx]["id"]] = round(score, 6)
            kept_indices.append(original_idx)
        yield _sse("rerank.out", {
            "latency_ms": rerank_lat,
            "kept":       kept_indices,
            "scores":     scores,
        })

        kept_docs = [rerank_docs[i] for i in kept_indices]

        # ── stage 06 — context assemble ──
        # (summary/prior were already loaded above for the query rewriter)
        yield _sse("stage.start", {"stage": "context"})

        blocks = []
        for cid, doc in enumerate(kept_docs, start=1):
            blocks.append({
                "cid":     cid,
                "src":     _src_label(doc),
                "body":    (doc.content or "")[:600],
                "tokens":  _approx_tokens(doc.content or ""),
                "origin":  ((cid - 1) % 5) + 1,
            })

        has_context = bool(blocks)
        system_prompt = _system_prompt(summary, has_context=has_context)
        ctx_text = "\n\n".join(f"[C{b['cid']}] {b['body']}" for b in blocks)

        sys_tokens = _approx_tokens(system_prompt)
        mem_tokens = sum((m.token_count or _approx_tokens(m.content)) for m in prior)
        ctx_tokens = sum(b["tokens"] for b in blocks)
        usr_tokens = _approx_tokens(payload.message)

        yield _sse("context.assemble", {
            "total_tokens": sys_tokens + mem_tokens + ctx_tokens + usr_tokens,
            "budget": [
                {"k": "system",  "tokens": sys_tokens, "color": "var(--c-transform)"},
                {"k": "memory",  "tokens": mem_tokens, "color": "var(--c-embed)"},
                {"k": "context", "tokens": ctx_tokens, "color": "var(--c-context)"},
                {"k": "user",    "tokens": usr_tokens, "color": "var(--c-vector)"},
            ],
            "blocks": blocks,
        })

        # ── stage 07 — generation (streaming) ──
        yield _sse("stage.start", {"stage": "generate"})
        yield _sse("generate.start", {
            "model":          llm.generation_model,
            "system_tokens":  sys_tokens,
        })

        # Emit citation registrations *before* the first token so the UI can
        # color-code [Cn] spans as they stream in.
        for b in blocks:
            yield _sse("generate.cite", {
                "cid":     b["cid"],
                "src":     b["src"],
                "preview": b["body"][:240],
                "origin":  b["origin"],
            })

        # Build the LLM messages — visible prior turns + this context + question.
        llm_messages: list[dict] = []
        for m in prior:
            if m.extra_info and m.extra_info.get("type") == "rag_context":
                continue
            llm_messages.append({"role": m.role, "content": m.content})
        if ctx_text:
            llm_messages.append({
                "role": "user",
                "content": f"[Retrieved context from knowledge base]\n{ctx_text}",
            })
        llm_messages.append({"role": "user", "content": payload.message})

        tg = time.time()
        answer_parts: list[str] = []
        try:
            # Run the blocking generator inside a thread iterator, hopping back
            # to the event loop between chunks so SSE frames flush in time.
            loop = asyncio.get_running_loop()
            gen = llm.stream(llm_messages, system_prompt=system_prompt, temperature=TEMPERATURE)

            def _next_delta(it):
                try:
                    return next(it)
                except StopIteration:
                    return None

            while True:
                delta = await loop.run_in_executor(None, _next_delta, gen)
                if delta is None:
                    break
                answer_parts.append(delta)
                yield _sse("generate.delta", {"delta": delta})
        except Exception as e:
            logger.exception("generate failed")
            yield _sse("error", {"stage": "generate", "message": f"generate failed: {e}"})
            return

        answer = "".join(answer_parts).strip()
        gen_lat = int((time.time() - tg) * 1000)
        tokens_in  = sys_tokens + mem_tokens + ctx_tokens + usr_tokens
        tokens_out = _approx_tokens(answer)
        cost_usd   = round(
            (tokens_in  * PRICE_IN_PER_MTOK  / 1_000_000)
          + (tokens_out * PRICE_OUT_PER_MTOK / 1_000_000),
            6,
        )

        # heuristic quality metrics — derived from rerank scores
        rr_scores = list(scores.values()) or [0.0]
        mrr = max(rr_scores)
        context_precision = sum(rr_scores) / max(1, len(rr_scores))
        # crude faithfulness proxy: fraction of citation markers actually
        # referenced in the answer
        cited_in_answer = sum(
            1 for b in blocks if f"[C{b['cid']}]" in answer
        )
        faithfulness = cited_in_answer / max(1, len(blocks))

        yield _sse("generate.done", {
            "tokens_in":  tokens_in,
            "tokens_out": tokens_out,
            "latency_ms": gen_lat,
            "cost_usd":   cost_usd,
            "metrics": {
                "mrr":               round(mrr, 3),
                "faithfulness":      round(faithfulness, 3),
                "context_precision": round(context_precision, 3),
            },
        })

        # ── persist (user + rag-context + assistant) ──
        try:
            user_msg = ChatMessage(
                role="user", content=payload.message, token_count=usr_tokens,
            )
            rag_msg = ChatMessage(
                role="user", content=ctx_text, token_count=ctx_tokens,
                extra_info={"type": "rag_context", "blocks": blocks},
            )
            asst_msg = ChatMessage(
                role="assistant", content=answer, token_count=tokens_out,
                extra_info={
                    "type": "assistant_turn",
                    "trace": {
                        "transform": {"hyde": hyde_text, "sub_queries": sub_qs},
                        "latency_ms": {
                            "transform": int((time.time() - t0) * 1000),
                            "bm25": bm_lat, "vector": vec_lat,
                            "rerank": rerank_lat, "generate": gen_lat,
                        },
                        "metrics": {
                            "mrr": round(mrr, 3),
                            "faithfulness": round(faithfulness, 3),
                            "context_precision": round(context_precision, 3),
                        },
                        "citations": [
                            {"cid": b["cid"], "src": b["src"], "origin": b["origin"]}
                            for b in blocks
                        ],
                    },
                    "cost_usd": cost_usd,
                },
            )
            await asyncio.to_thread(
                insert_messages_batch, chat_id, [user_msg, rag_msg, asst_msg],
            )
            # background-summarise older turns — don't block turn.end on this
            asyncio.create_task(asyncio.to_thread(update_summary, chat_id))
        except Exception as e:
            logger.exception("persist failed")
            # don't fail the whole turn — answer already streamed
            yield _sse("error", {"stage": "generate", "message": f"persist failed: {e}"})

        yield _sse("turn.end", {
            "total_latency_ms": int((time.time() - t0) * 1000),
        })

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control":     "no-cache",
            "X-Accel-Buffering": "no",
            "Connection":        "keep-alive",
        },
    )


# ── shared helpers for the chat stream ────────────────────────────────────────

def _auto_title(text: str) -> str:
    clean = " ".join(text.split())
    return clean if len(clean) <= 56 else clean[:56] + "…"


def _doc_id(doc: DBDocument) -> str:
    return f"{doc.document_id}::{doc.page_number}"


def _src_label(doc: DBDocument) -> str:
    name = (doc.document_name or doc.document_id or "?")[:80]
    page = doc.page_number if doc.page_number is not None else "?"
    return f"{name} · §{page}"


def _approx_tokens(text: str) -> int:
    """Cheap tokenizer-free estimate — ~4 chars/token for english prose."""
    return max(1, len(text or "") // 4)


_REFUSAL_TEXT = (
    "I don't have enough information in the ingested knowledge base to answer "
    "that. Try ingesting a relevant paper or rephrasing the question."
)


def _system_prompt(summary: str, *, has_context: bool) -> str:
    """Strict grounding prompt. Refuses gracefully when context is missing."""
    if not has_context:
        return (
            "You are a careful, technical assistant. The knowledge-base "
            "retrieval step returned NO relevant passages for this question. "
            "You MUST decline to answer rather than rely on general knowledge. "
            "Respond with exactly: " + _REFUSAL_TEXT
            + ("\n\nEarlier conversation summary:\n" + summary if summary else "")
        )
    base = (
        "You are a careful, technical assistant grounded in a knowledge base.\n"
        "RULES — follow strictly:\n"
        "1. Answer ONLY from the retrieved context labelled [C1], [C2], … below.\n"
        "2. After each factual claim, cite the source inline with its [Cn] tag.\n"
        "3. If the retrieved context does NOT contain enough information to "
        "answer the user's question, you MUST refuse. Reply with exactly: "
        + _REFUSAL_TEXT + "\n"
        "4. Do NOT use general knowledge, prior training, or invent details.\n"
        "5. Do NOT preface with 'Based on my knowledge' or similar — the user "
        "only wants grounded answers.\n"
        "6. Keep replies concise and technical; quote phrasing from the "
        "context where helpful."
    )
    if summary:
        base += f"\n\nEarlier conversation summary:\n{summary}"
    return base
