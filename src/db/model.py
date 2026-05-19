from pydantic_core import BaseModel

class Document(BaseModel):
    content: str
    embedding: list[float]
    document_id: str
    document_name: str
    page_number: int