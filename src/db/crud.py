from .model import Chat, ChatMessage, Document
from typing import Optional
from .connect import get_cursor
import time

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
        id=c_id, title=title, created_at=created_at,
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
        chats.append(Chat(messages=messages, id=chat_id, title=title, created_at=created_at))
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
            (chat_id, role, content, token_count, extra_info)
        )
        return cur.fetchone()[0]
    
def insert_messages_batch(chat_id: int, messages: list[ChatMessage]) -> list[int]:
    """Insert multiple messages and return their ids."""
    with get_cursor() as cur:
        message_values = [(chat_id, msg.role, msg.content, msg.token_count, msg.extra_info) for msg in messages]
        args_str = ",".join(cur.mogrify("(%s, %s, %s, %s, %s)", mv).decode('utf-8') for mv in message_values)
        cur.execute(f"INSERT INTO chat_messages (chat_id, role, content, token_count, extra_info) VALUES {args_str} RETURNING id")
        return [row[0] for row in cur.fetchall()]

def update_chat_summary(chat_id: int, summary: str, summary_until_message_id: int) -> None:
    """Update chat summary and tracking."""
    with get_cursor() as cur:
        cur.execute(
            """UPDATE chats SET summary = %s, summary_until_message_id = %s WHERE id = %s""",
            (summary, summary_until_message_id, chat_id)
        )