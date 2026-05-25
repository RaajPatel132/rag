from .model import Chat, ChatMessage, Document
from typing import Optional
from .connect import get_cursor
from psycopg2.extras import Json
import time


def _jsonb(v):
    """Wrap a dict so psycopg2 can adapt it to JSONB. Passes None through."""
    return Json(v) if v is not None else None

def insert_document_chunk(document: Document) -> None:
    # 'with' handles cursor close, connection commit/rollback, and pool return
    with get_cursor() as cur:
        cur.execute(
            """INSERT INTO documents (content, embedding, document_id, document_name, page_number) 
               VALUES (%s, %s::vector, %s, %s, %s)""",
            (document.content, document.embedding, document.document_id, document.document_name, document.page_number)
        )
def insert_document(document: str, document_id: str, document_name: str) -> None:
    with get_cursor() as cur:
        cur.execute(
            """INSERT INTO pdf_documents (content, document_id, document_name) 
               VALUES (%s, %s, %s)""",
            (document, document_id, document_name)
        )

def get_all_documents() -> list[dict]:
    """Return ingested documents (one row per paper) plus their chunk count."""
    with get_cursor() as cur:
        cur.execute("""
            SELECT
                p.document_id,
                p.document_name,
                LEFT(p.content, 240) AS preview,
                COALESCE(c.chunks, 0) AS chunks
            FROM pdf_documents p
            LEFT JOIN (
                SELECT document_id, COUNT(*) AS chunks
                FROM documents
                WHERE document_id IS NOT NULL
                GROUP BY document_id
            ) c USING (document_id)
            ORDER BY p.document_name
        """)
        rows = cur.fetchall()
    return [
        {
            "document_id":   r[0],
            "document_name": r[1],
            "content":       r[2] or "",
            "chunks":        r[3] or 0,
        }
        for r in rows
    ]



def get_document_chunks_by_id(document_id: str) -> Document | None:
    with get_cursor() as cur:
        cur.execute("SELECT content, embedding, document_id, document_name, page_number FROM documents WHERE document_id = %s", (document_id,))
        row = cur.fetchone()
    if row:
        return Document(content=row[0], embedding=row[1], document_id=row[2], document_name=row[3], page_number=row[4])
    return None

def similarity_search(query_embedding: list[float], top_k: int = 5) -> list[Document]:
    with get_cursor() as cur:
        cur.execute("""
            SELECT content, embedding, document_id, document_name, page_number
            FROM documents
            ORDER BY embedding <-> %s::vector
            LIMIT %s
        """, (query_embedding, top_k))
        rows = cur.fetchall()
    return [Document(content=row[0], embedding=row[1], document_id=row[2], document_name=row[3], page_number=row[4]) for row in rows]

def bm25_search(query: str, top_k: int = 5) -> list[Document]:
    with get_cursor() as cur:
        cur.execute("""
            SELECT content, embedding, document_id, document_name, page_number
            FROM documents
            WHERE content_tsv @@ plainto_tsquery('english', %s)
            ORDER BY ts_rank(content_tsv, plainto_tsquery('english', %s)) DESC
            LIMIT %s
        """, (query, query, top_k))
        rows = cur.fetchall()
    return [Document(content=row[0], embedding=row[1], document_id=row[2], document_name=row[3], page_number=row[4]) for row in rows]

def delete_document(document_id: str) -> None:
    """Remove a document everywhere — chunks AND the full-text row."""
    with get_cursor() as cur:
        cur.execute("DELETE FROM documents     WHERE document_id = %s", (document_id,))
        cur.execute("DELETE FROM pdf_documents WHERE document_id = %s", (document_id,))


def document_exists(document_id: str) -> bool:
    """Truth check for ingestion conflict — `pdf_documents` is the canonical
    'paper has been ingested' record (it has the PK)."""
    with get_cursor() as cur:
        cur.execute("SELECT 1 FROM pdf_documents WHERE document_id = %s", (document_id,))
        return cur.fetchone() is not None


def get_document_full(document_id: str) -> dict | None:
    """Fetch a document's full markdown body + per-chunk rows including
    embeddings. The embedding column comes back as a list[float] courtesy of
    pgvector's psycopg2 adapter (register_vector in connect.py)."""
    with get_cursor() as cur:
        cur.execute(
            "SELECT document_id, document_name, content FROM pdf_documents WHERE document_id = %s",
            (document_id,),
        )
        head = cur.fetchone()
        if not head:
            return None
        cur.execute("""
            SELECT id, page_number, content, embedding
            FROM documents
            WHERE document_id = %s
            ORDER BY page_number
        """, (document_id,))
        chunk_rows = cur.fetchall()
    return {
        "document_id":   head[0],
        "document_name": head[1],
        "content":       head[2] or "",
        "chunks": [
            {
                "id":          r[0],
                "page_number": r[1],
                "content":     r[2] or "",
                "embedding":   r[3],   # numpy array or list[float] (1536-d)
            }
            for r in chunk_rows
        ],
    }


def list_document_centroids(exclude_id: str | None = None) -> list[dict]:
    """Per-document centroid (mean of chunk embeddings) for all ingested papers.

    Used to compute corpus neighbours. Done as a single SQL aggregate when
    pgvector supports AVG(vector); falls back to a Python aggregation if not.
    """
    with get_cursor() as cur:
        try:
            # pgvector >= 0.5 supports AVG over vector columns.
            sql = """
                SELECT d.document_id,
                       COALESCE(p.document_name, d.document_id) AS name,
                       AVG(d.embedding) AS centroid
                FROM documents d
                LEFT JOIN pdf_documents p USING (document_id)
                WHERE d.document_id IS NOT NULL
                  {extra}
                GROUP BY d.document_id, p.document_name
            """
            extra = "AND d.document_id <> %s" if exclude_id else ""
            params = (exclude_id,) if exclude_id else ()
            cur.execute(sql.format(extra=extra), params)
            rows = cur.fetchall()
            return [
                {"document_id": r[0], "document_name": r[1], "centroid": r[2]}
                for r in rows
            ]
        except Exception:
            # Older pgvector — fall back to per-doc fetch.
            cur.execute("""
                SELECT d.document_id,
                       COALESCE(p.document_name, d.document_id),
                       d.embedding
                FROM documents d
                LEFT JOIN pdf_documents p USING (document_id)
                WHERE d.document_id IS NOT NULL
                {extra}
            """.format(extra="AND d.document_id <> %s" if exclude_id else ""),
            (exclude_id,) if exclude_id else ())
            buckets: dict[str, dict] = {}
            for doc_id, name, emb in cur.fetchall():
                b = buckets.setdefault(doc_id, {"name": name, "embs": []})
                b["embs"].append(emb)
            return [
                {"document_id": k, "document_name": v["name"], "_embs": v["embs"]}
                for k, v in buckets.items()
            ]

def create_chat(title: str = "New Chat") -> int:
    """Create a new chat session and return its id."""
    with get_cursor() as cur:
        cur.execute(
            "INSERT INTO chats (title) VALUES (%s) RETURNING id",
            (title,)
        )
        return cur.fetchone()[0]

def get_chat(chat_id: int) -> Chat | None:
    """Fetch a chat with all messages, summary, and summary boundary."""
    with get_cursor() as cur:
        cur.execute(
            "SELECT id, title, created_at, summary, summary_until_message_id FROM chats WHERE id = %s",
            (chat_id,)
        )
        chat_row = cur.fetchone()
        if not chat_row:
            return None
        c_id, title, created_at, summary, summary_until_message_id = chat_row
        cur.execute(
            "SELECT id, role, content, token_count, extra_info FROM chat_messages WHERE chat_id = %s ORDER BY id",
            (chat_id,)
        )
        message_rows = cur.fetchall()
    messages = [
        ChatMessage(id=row[0], role=row[1], content=row[2], token_count=row[3], extra_info=row[4])
        for row in message_rows
    ]
    return Chat(
        id=c_id, title=title,
        created_at=created_at.isoformat() if created_at is not None else None,
        summary=summary, summary_until_message_id=summary_until_message_id,
        messages=messages
    )

def get_all_chats() -> list[Chat]:
    with get_cursor() as cur:
        cur.execute("SELECT id, title, created_at FROM chats")
        chat_rows = cur.fetchall()
        
    chats = []
    for chat_row in chat_rows:
        chat_id, title, created_at = chat_row
        with get_cursor() as cur:
            cur.execute("SELECT role, content, extra_info FROM chat_messages WHERE chat_id = %s ORDER BY id", (chat_id,))
            messages_rows = cur.fetchall()
        messages = [ChatMessage(role=row[0], content=row[1], extra_info=row[2]) for row in messages_rows]
        chats.append(Chat(
            messages=messages, id=chat_id, title=title,
            created_at=created_at.isoformat() if created_at is not None else None,
        ))
    return chats

def get_chat_messages(chat_id: int) -> Chat | None:
    """Alias for get_chat — prefer get_chat for new code."""
    return get_chat(chat_id)

def update_chat(chat_id: int, chat_title: str) -> None:
    with get_cursor() as cur:
        cur.execute(
            "UPDATE chats SET title = %s WHERE id = %s",
            (chat_title, chat_id)
        )

def delete_chat(chat_id: int) -> None:
    with get_cursor() as cur:
        cur.execute("DELETE FROM chats WHERE id = %s", (chat_id,))

def insert_chat_message(chat_id: int, role: str, content: str, token_count: int, extra_info: dict | None = None) -> int:
    """Insert a message and return its id."""
    with get_cursor() as cur:
        cur.execute(
            """INSERT INTO chat_messages (chat_id, role, content, token_count, extra_info)
               VALUES (%s, %s, %s, %s, %s) RETURNING id""",
            (chat_id, role, content, token_count, _jsonb(extra_info))
        )
        return cur.fetchone()[0]

def insert_messages_batch(chat_id: int, messages: list[ChatMessage]) -> list[int]:
    """Insert multiple messages and return their ids."""
    with get_cursor() as cur:
        values_sql = ",".join(["(%s, %s, %s, %s, %s)"] * len(messages))
        params: list = []
        for msg in messages:
            params.extend([
                chat_id, msg.role, msg.content,
                msg.token_count, _jsonb(msg.extra_info),
            ])
        cur.execute(
            f"""INSERT INTO chat_messages
                  (chat_id, role, content, token_count, extra_info)
                VALUES {values_sql} RETURNING id""",
            params,
        )
        return [row[0] for row in cur.fetchall()]

def update_chat_summary(chat_id: int, summary: str, summary_until_message_id: int) -> None:
    """Update chat summary and tracking."""
    with get_cursor() as cur:
        cur.execute(
            """UPDATE chats SET summary = %s, summary_until_message_id = %s WHERE id = %s""",
            (summary, summary_until_message_id, chat_id)
        )


# ─────────────────────────────────────────────────────────────────────────────
#  Aggregated / scored helpers — used by the new /v1 surface.
# ─────────────────────────────────────────────────────────────────────────────

def list_chats_with_aggregates() -> list[dict]:
    """Return chats with derived `preview`, `turns` (user-message count), and
    `tokens` (sum across all messages). One round-trip via lateral subqueries.

    The `rag_context` system messages (role='user', extra_info.type='rag_context')
    are excluded from `preview` and `turns` so the UI sees the real question.
    """
    with get_cursor() as cur:
        cur.execute("""
            SELECT
                c.id, c.title, c.created_at,
                (
                  SELECT content FROM chat_messages
                   WHERE chat_id = c.id
                     AND role = 'user'
                     AND (extra_info IS NULL
                          OR extra_info->>'type' IS DISTINCT FROM 'rag_context')
                   ORDER BY id DESC LIMIT 1
                )                                                       AS preview,
                (SELECT COUNT(*) FROM chat_messages
                   WHERE chat_id = c.id
                     AND role = 'user'
                     AND (extra_info IS NULL
                          OR extra_info->>'type' IS DISTINCT FROM 'rag_context')
                )                                                       AS turns,
                COALESCE((
                  SELECT SUM(token_count) FROM chat_messages
                   WHERE chat_id = c.id
                ), 0)                                                   AS tokens
            FROM chats c
            ORDER BY c.created_at DESC
        """)
        rows = cur.fetchall()
    return [
        {
            "id":         r[0],
            "title":      r[1],
            "created_at": r[2].isoformat() if r[2] else None,
            "preview":    (r[3] or "")[:240],
            "turns":      r[4] or 0,
            "tokens":     r[5] or 0,
        }
        for r in rows
    ]


def chat_exists(chat_id: int) -> bool:
    with get_cursor() as cur:
        cur.execute("SELECT 1 FROM chats WHERE id = %s", (chat_id,))
        return cur.fetchone() is not None


def similarity_search_scored(
    query_embedding: list[float], top_k: int = 10,
) -> list[tuple[Document, float]]:
    """Vector search returning (document, cosine_similarity). Higher is better."""
    with get_cursor() as cur:
        cur.execute("""
            SELECT content, embedding, document_id, document_name, page_number,
                   1 - (embedding <=> %s::vector) AS cos_sim
            FROM documents
            ORDER BY embedding <=> %s::vector
            LIMIT %s
        """, (query_embedding, query_embedding, top_k))
        rows = cur.fetchall()
    return [
        (
            Document(
                content=r[0], embedding=r[1],
                document_id=r[2], document_name=r[3], page_number=r[4],
            ),
            float(r[5]),
        )
        for r in rows
    ]


def bm25_search_scored(query: str, top_k: int = 10) -> list[tuple[Document, float]]:
    """BM25-ish (Postgres ts_rank) search returning (document, score)."""
    with get_cursor() as cur:
        cur.execute("""
            SELECT content, embedding, document_id, document_name, page_number,
                   ts_rank_cd(content_tsv, plainto_tsquery('english', %s)) AS rk
            FROM documents
            WHERE content_tsv @@ plainto_tsquery('english', %s)
            ORDER BY rk DESC
            LIMIT %s
        """, (query, query, top_k))
        rows = cur.fetchall()
    return [
        (
            Document(
                content=r[0], embedding=r[1],
                document_id=r[2], document_name=r[3], page_number=r[4],
            ),
            float(r[5]),
        )
        for r in rows
    ]