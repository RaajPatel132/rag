from src.db.model import Document
from langchain_cohere import CohereEmbeddings, CohereRerank
from dotenv import load_dotenv
import os

load_dotenv()
COHERE_API_KEY = os.getenv("COHERE_API_KEY")

def rerank_documents(documents: list[Document], query: str) -> list[Document]:
    """Rerank documents based on relevance to the query using a simple heuristic."""
    embedding = CohereEmbeddings(model="embed-english-v3.0", cohere_api_key=COHERE_API_KEY).embed_query(query)
    reranker = CohereRerank(model="rerank-english-v3.0", cohere_api_key=COHERE_API_KEY)
    scores = reranker.rerank(query, [doc.content for doc in documents], embedding)
    ranked_docs = sorted(zip(documents, scores), key=lambda x: x[1], reverse=True)
    return [doc for doc, score in ranked_docs]

    