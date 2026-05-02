import os
from typing import TypedDict
from langgraph.graph import StateGraph, END
from langchain_google_genai import ChatGoogleGenerativeAI
from src.retriever import HybridRetriever, RetrievedChunk
from src.prompts import build_messages
from dotenv import load_dotenv

load_dotenv()

llm = ChatGoogleGenerativeAI(
    model="gemini-2.5-flash",
    google_api_key=os.getenv("GOOGLE_API_KEY"),
    max_output_tokens=1000
)


class RAGState(TypedDict):
    query: str
    retrieved_chunks: list[RetrievedChunk]
    answer: str
    citations: list[str]
    final_response: str


def _extract_text(content: list | str) -> str:
    if isinstance(content, list):
        return " ".join(
            block["text"] for block in content
            if isinstance(block, dict) and "text" in block
        )
    return content


def retrieval_node(state: RAGState, retriever: HybridRetriever) -> dict:
    print(f"Retrieving chunks for: {state['query']}")
    chunks = retriever.retrieve(state["query"], top_k=5)
    return {"retrieved_chunks": chunks}


def generation_node(state: RAGState) -> dict:
    print("Generating answer...")

    context = "\n\n".join(
        f"[Source {i+1}]: {chunk['text']}"
        for i, chunk in enumerate(state["retrieved_chunks"])
    )

    messages = build_messages(
        "rag_pipeline.yaml",
        "generation",
        context=context,
        query=state["query"],
    )

    response = llm.invoke(messages)
    return {"answer": _extract_text(response.content)}


def citation_node(state: RAGState) -> dict:
    print("Formatting citations...")

    citations: list[str] = []
    for i, chunk in enumerate(state["retrieved_chunks"]):
        meta = chunk.get("metadata", {})
        title = meta.get("title", "Unknown source")
        url = meta.get("url", "")
        score = chunk.get("relevance_score", 0.0)
        snippet = chunk["text"][:120].replace("\n", " ")

        ref = f"[{i+1}] {title}"
        if url:
            ref += f" ({url})"
        ref += f" — score: {score} — \"{snippet}...\""
        citations.append(ref)

    final_response = f"{state['answer']}\n\n---\n**Sources:**\n" + "\n".join(citations)

    return {"citations": citations, "final_response": final_response}


def build_pipeline(retriever: HybridRetriever) -> StateGraph:
    def retrieval(state: RAGState) -> dict:
        return retrieval_node(state, retriever)

    graph = StateGraph(RAGState)
    graph.add_node("retrieval", retrieval)
    graph.add_node("generation", generation_node)
    graph.add_node("citation", citation_node)

    graph.set_entry_point("retrieval")
    graph.add_edge("retrieval", "generation")
    graph.add_edge("generation", "citation")
    graph.add_edge("citation", END)

    return graph.compile()


if __name__ == "__main__":
    from src.retriever import load_retriever

    retriever = load_retriever()
    pipeline = build_pipeline(retriever)

    result = pipeline.invoke({
        "query": "What are the main challenges in RAG systems?",
        "retrieved_chunks": [],
        "answer": "",
        "citations": [],
        "final_response": ""
    })

    print("\n" + "=" * 60)
    print(result["final_response"])
