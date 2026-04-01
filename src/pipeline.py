# src/pipeline.py
import os
from typing import TypedDict, Annotated
from langgraph.graph import StateGraph, END
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_core.messages import HumanMessage, SystemMessage
from src.retriever import HybridRetriever
from dotenv import load_dotenv

load_dotenv()

llm = ChatGoogleGenerativeAI(
    model="gemini-flash-latest",
    google_api_key=os.getenv("GOOGLE_API_KEY"),
    max_output_tokens=1000
)


# State — shared across all nodes
class RAGState(TypedDict):
    query: str                    # user question
    retrieved_chunks: list[dict]  # from retriever
    answer: str                   # generated answer
    citations: list[str]          # source references
    final_response: str           # formatted output

# Node 1 — Retrieval
def retrieval_node(state: RAGState, retriever: HybridRetriever) -> RAGState:
    print(f"Retrieving chunks for: {state['query']}")
    
    chunks = retriever.retrieve(state['query'], top_k=5)
    return {"retrieved_chunks": chunks}

# Node 2 — Answer Generation
def generation_node(state: RAGState) -> RAGState:
    print("Generating answer...")
    
    # Build context from retrieved chunks
    context = "\n\n".join([
        f"[Source {i+1}]: {chunk['text']}"
        for i, chunk in enumerate(state['retrieved_chunks'])
    ])
    
    messages = [
        SystemMessage(content="""You are a research assistant helping users 
        understand AI research papers. Answer ONLY based on the provided context.
        If the context doesn't contain enough information, say so clearly.
        Never make up information. Be precise and technical."""),
        
        HumanMessage(content=f"""Context:
{context}

Question: {state['query']}

Provide a clear, accurate answer based strictly on the context above.""")
    ]
    
    response = llm.invoke(messages)
    if isinstance(response.content, list):
        answer = " ".join(
            block['text'] for block in response.content 
            if isinstance(block, dict) and 'text' in block
        )
    else:
        answer = response.content

    return {"answer": answer}


# Node 3 — Citation Formatting
def citation_node(state: RAGState) -> RAGState:
    print("Formatting citations...")
    
    citations = [
        f"[{i+1}] Relevance: {chunk['relevance_score']} — {chunk['text'][:100]}..."
        for i, chunk in enumerate(state['retrieved_chunks'])
    ]
    
    final_response = f"""
{state['answer']}

---
**Sources:**
{chr(10).join(citations)}
    """.strip()
    
    return {
        "citations": citations,
        "final_response": final_response
    }

def build_pipeline(retriever: HybridRetriever):
    """Build LangGraph pipeline"""
    
    # Bind retriever to node
    def retrieval(state):
        return retrieval_node(state, retriever)
    
    # Build graph
    graph = StateGraph(RAGState)
    
    # Add nodes
    graph.add_node("retrieval", retrieval)
    graph.add_node("generation", generation_node)
    graph.add_node("citation", citation_node)
    
    # Add edges — linear flow
    graph.set_entry_point("retrieval")
    graph.add_edge("retrieval", "generation")
    graph.add_edge("generation", "citation")
    graph.add_edge("citation", END)
    
    return graph.compile()

if __name__ == "__main__":
    from retriever import load_retriever
    
    retriever = load_retriever()
    pipeline = build_pipeline(retriever)
    
    # Test query
    result = pipeline.invoke({
        "query": "What are the main challenges in RAG systems?",
        "retrieved_chunks": [],
        "answer": "",
        "citations": [],
        "final_response": ""
    })
    
    print("\n" + "="*60)
    print(result['final_response'])