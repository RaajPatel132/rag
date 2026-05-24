from pydantic import BaseModel

class Document(BaseModel):
    content: str
    embedding: list[float]
    document_id: str
    document_name: str
    page_number: int

class ChatMessage(BaseModel):
    role: str
    content: str
    extra_info: dict | None = None
    token_count: int | None = None
    id: int | None = None

class Chat(BaseModel):
    messages: list[ChatMessage]
    id: int | None = None
    created_at: str | None = None
    title: str | None = None
    summary: str | None = None
    summary_until_message_id: int | None = None