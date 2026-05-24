from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, UploadFile, status
from pydantic import BaseModel

from src.agent.agent import chat as agent_chat
from src.db.connect import check_db_connection, close_pool, init_db
from src.db.crud import (
    delete_chat,
    delete_document,
    get_all_chats,
    get_all_documents,
    get_chat,
    get_document_by_id,
    update_chat,
)
from src.rag.ingest import ingest_document
from src.rag.parser import parse_document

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
    """Delete all chunks belonging to a document by its id."""
    if not get_document_by_id(document_id):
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
