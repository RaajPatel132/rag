# src/retriever.py
import cohere
import os
from rank_bm25 import BM25Okapi
from langchain_chroma import Chroma
from langchain_huggingface import HuggingFaceEmbeddings
from dotenv import load_dotenv

load_dotenv()

embeddings = HuggingFaceEmbeddings(
    model_name="sentence-transformers/all-MiniLM-L6-v2"
)

co = cohere.Client(os.getenv("COHERE_API_KEY"))

class HybridRetriever:
    def __init__(self, vectorstore: Chroma, chunks: list[str]):
        self.vectorstore = vectorstore
        self.chunks = chunks
        
        # Build BM25 index from chunks
        tokenized = [chunk.lower().split() for chunk in chunks]
        self.bm25 = BM25Okapi(tokenized)
        
        print(f"HybridRetriever ready — {len(chunks)} chunks indexed")
    
    def vector_search(self, query: str, k: int = 20) -> list[dict]:
        """Semantic search via ChromaDB"""
        results = self.vectorstore.similarity_search_with_score(query, k=k)
        return [
            {
                "text": doc.page_content,
                "metadata": doc.metadata,
                "vector_score": float(score),
                "source": "vector"
            }
            for doc, score in results
        ]
    
    def bm25_search(self, query: str, k: int = 20) -> list[dict]:
        """Keyword search via BM25"""
        tokenized_query = query.lower().split()
        scores = self.bm25.get_scores(tokenized_query)
        
        # Get top-k indices
        top_indices = sorted(
            range(len(scores)), 
            key=lambda i: scores[i], 
            reverse=True
        )[:k]
        
        return [
            {
                "text": self.chunks[i],
                "metadata": {},
                "bm25_score": float(scores[i]),
                "source": "bm25"
            }
            for i in top_indices
        ]
    
    def hybrid_search(self, query: str, k: int = 20) -> list[str]:
        """Combine BM25 + vector results"""
        vector_results = self.vector_search(query, k=k)
        bm25_results = self.bm25_search(query, k=k)
        
        # Combine — deduplicate by text
        seen = set()
        combined = []
        
        for result in vector_results + bm25_results:
            text = result['text']
            if text not in seen:
                seen.add(text)
                combined.append(text)
        
        return combined[:k]  # return top k unique chunks
    
    def retrieve(self, query: str, top_k: int = 5) -> list[dict]:
        """Full pipeline — hybrid search + reranking"""
        
        # Step 1 — hybrid search → top 20 candidates
        candidates = self.hybrid_search(query, k=20)
        
        if not candidates:
            return []
        
        # Step 2 — rerank with Cohere
        reranked = co.rerank(
            query=query,
            documents=candidates,
            top_n=top_k,
            model="rerank-english-v3.0"
        )
        
        # Step 3 — return top 5 with scores
        results = []
        for hit in reranked.results:
            results.append({
                "text": candidates[hit.index],
                "relevance_score": round(hit.relevance_score, 4)
            })
        
        return results


def load_retriever() -> HybridRetriever:
    """Load existing ChromaDB and build retriever"""
    vectorstore = Chroma(
        persist_directory="./chroma_db",
        embedding_function=embeddings
    )
    
    # Get all chunks from ChromaDB
    data = vectorstore.get()
    chunks = data['documents']
    
    return HybridRetriever(vectorstore, chunks)


if __name__ == "__main__":
    retriever = load_retriever()
    
    # Test retrieval
    query = "How does RAG improve LLM accuracy?"
    results = retriever.retrieve(query, top_k=5)
    
    print(f"\nQuery: {query}")
    print(f"Top {len(results)} results:\n")
    for i, r in enumerate(results):
        print(f"[{i+1}] Relevance: {r['relevance_score']}")
        print(f"     Text: {r['text'][:150]}...")
        print()