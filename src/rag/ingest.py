import os

from langchain_openai import OpenAIEmbeddings 
from dotenv import load_dotenv

from src.db.model import Document
from src.db.crud import insert_document, insert_document_chunk

def chunk_document(document: str, chunk_size: int = 400, overlap: int = 80) -> list[str]:
    """Split a document into chunks of specified size with optional overlap."""
    return [document[i:i + chunk_size] for i in range(0, len(document), chunk_size - overlap)]

def embeddings() -> OpenAIEmbeddings:
    """Initialize and return an instance of OpenAIEmbeddings."""
    load_dotenv()
    OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
    return OpenAIEmbeddings(model="text-embedding-3-small", openai_api_key=OPENAI_API_KEY)

def ingest_document(document: str, document_id: str, document_name: str) -> None:
    """Chunk the document, generate embeddings for each chunk, and store in the database."""
    chunks = chunk_document(document)
    for page_number, chunk in enumerate(chunks):
        embedding = embeddings().embed_query(chunk)
        doc = Document(
            content=chunk,
            embedding=embedding,
            document_id=document_id,
            document_name=document_name,
            page_number=page_number
        )
        insert_document_chunk(doc)
    insert_document(document, document_id, document_name)