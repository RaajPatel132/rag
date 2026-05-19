import psycopg2
from .model import Document
# Removed create_db dependency here; table initialization should happen at app startup
from .connect import get_cursor, init_db

def insert_document(document: Document) -> None:
    # 'with' handles cursor close, connection commit/rollback, and pool return
    with get_cursor() as cur:
        cur.execute(
            """INSERT INTO documents (content, embedding, document_id, document_name, page_number) 
               VALUES (%s, %s::vector, %s, %s, %s)""",
            (document.content, document.embedding, document.document_id, document.document_name, document.page_number)
        )

def get_all_documents() -> list[Document]:
    with get_cursor() as cur:
        cur.execute("SELECT content, embedding, document_id, document_name, page_number FROM documents")
        rows = cur.fetchall()
    return [Document(content=row[0], embedding=row[1], document_id=row[2], document_name=row[3], page_number=row[4]) for row in rows]

def get_document_by_id(document_id: str) -> Document | None:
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
    with get_cursor() as cur:
        cur.execute("DELETE FROM documents WHERE document_id = %s", (document_id,))