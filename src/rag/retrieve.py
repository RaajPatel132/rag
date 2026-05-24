from typing import Optional

from langchain_openai import OpenAIEmbeddings

from src.db.crud import similarity_search, bm25_search as bm25_search_db
from src.db.model import Document


def vector_search(query: str, top_k: int = 5, similarity_threshold: Optional[float] = None) -> list[Document]:
    """Perform a similarity search for the query and return the top_k most relevant documents."""
    embedding = OpenAIEmbeddings(model="text-embedding-3-small").embed_query(query)
    return similarity_search(embedding, top_k)


def bm25_search(query: str, top_k: int = 5) -> list[Document]:
    """Full-text BM25 search via Postgres tsvector."""
    return bm25_search_db(query, top_k)


def hybrid_search(query: str, top_k: int = 10, similarity_threshold: Optional[float] = None) -> list[Document]:
    """Combine vector search and BM25 search results using Reciprocal Rank Fusion."""
    vector_results = vector_search(query, top_k, similarity_threshold)
    bm25_results = bm25_search(query, top_k)

    combined_scores: dict[str, float] = {}
    for rank, doc in enumerate(vector_results):
        combined_scores[doc.document_id] = combined_scores.get(doc.document_id, 0) + 1 / (rank + 1)
    for rank, doc in enumerate(bm25_results):
        combined_scores[doc.document_id] = combined_scores.get(doc.document_id, 0) + 1 / (rank + 1)

    top_ids = {doc_id for doc_id, _ in sorted(combined_scores.items(), key=lambda x: x[1], reverse=True)[:top_k]}

    seen: set[str] = set()
    results: list[Document] = []
    for doc in vector_results + bm25_results:
        if doc.document_id in top_ids and doc.document_id not in seen:
            seen.add(doc.document_id)
            results.append(doc)
    return results[:top_k]
