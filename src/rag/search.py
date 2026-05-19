from typing import Optional

from langchain_openai import OpenAIEmbeddings

from db.crud import similarity_search, bm25_search
from db.model import Document

def vector_search(query: str, top_k: int = 5, similarity_threshold: Optional[float] = None) -> list[Document]:
    """Perform a similarity search for the query and return the top_k most relevant documents."""
    embedding = OpenAIEmbeddings(model="text-embedding-3-small").embed_query(query)
    return similarity_search(embedding, top_k)

def bm25_search(query: str, top_k: int = 5) -> list[Document]:
    """Perform a BM25 search for the query and return the top_k most relevant documents."""
    # Placeholder for BM25 implementation; would require additional setup and indexing
    return bm25_search(query, top_k)

def hybrid_search(query: str, top_k: int = 10, similarity_threshold: Optional[float] = None) -> list[Document]:
    """Combine vector search and BM25 search results for a more comprehensive retrieval."""
    vector_results = vector_search(query, top_k, similarity_threshold)
    bm25_results = bm25_search(query, top_k)

    # Reciprocal Rank Fusion
    combined_results = {}
    for rank, doc in enumerate(vector_results):
        combined_results[doc.document_id] = combined_results.get(doc.document_id, 0) + 1 / (rank + 1)
    for rank, doc in enumerate(bm25_results):
        combined_results[doc.document_id] = combined_results.get(doc.document_id, 0) + 1 / (rank + 1)

    # Sort by combined score and return top_k
    sorted_docs = sorted(combined_results.items(), key=lambda item: item[1], reverse=True)
    top_docs = [doc_id for doc_id, score in sorted_docs[:top_k]] 
    return [doc for doc in vector_results + bm25_results if doc.document_id in top_docs][:top_k]