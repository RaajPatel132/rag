# app.py
import os
import asyncio
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from dotenv import load_dotenv
from src.retriever import load_retriever
from src.pipeline import build_pipeline
from src.prompts import build_messages

load_dotenv()

app = FastAPI(title="RAG Research Assistant")

# Load retriever and pipeline at startup
retriever = load_retriever()
pipeline = build_pipeline(retriever)

class QueryRequest(BaseModel):
    question: str

class QueryResponse(BaseModel):
    question: str
    answer: str
    citations: list[str]

# Standard endpoint — returns full response
@app.post("/ask", response_model=QueryResponse)
async def ask(request: QueryRequest):
    result = pipeline.invoke({
        "query": request.question,
        "retrieved_chunks": [],
        "answer": "",
        "citations": [],
        "final_response": ""
    })
    
    return QueryResponse(
        question=request.question,
        answer=result['answer'],
        citations=result['citations']
    )

# Streaming endpoint — streams tokens as they arrive
@app.post("/ask/stream")
async def ask_stream(request: QueryRequest):
    
    async def generate():
        try:
            chunks = retriever.retrieve(request.question, top_k=5)

            context = "\n\n".join(
                f"[Source {i+1}]: {chunk['text']}"
                for i, chunk in enumerate(chunks)
            )

            from langchain_google_genai import ChatGoogleGenerativeAI

            streaming_llm = ChatGoogleGenerativeAI(
                model="gemini-2.5-flash",
                google_api_key=os.getenv("GOOGLE_API_KEY"),
                streaming=True
            )

            messages = build_messages(
                "rag_pipeline.yaml",
                "streaming",
                context=context,
                query=request.question,
            )

            async for token in streaming_llm.astream(messages):
                if token.content:
                    if isinstance(token.content, list):
                        for block in token.content:
                            if isinstance(block, dict) and "text" in block:
                                yield f"data: {block['text']}\n\n"
                    else:
                        yield f"data: {token.content}\n\n"

            yield "data: \n\nSOURCES:\n\n"
            for i, chunk in enumerate(chunks):
                meta = chunk.get("metadata", {})
                title = meta.get("title", "Unknown source")
                url = meta.get("url", "")
                label = f"[{i+1}] {title}" + (f" ({url})" if url else "")
                yield f"data: {label}\n\n"

            yield "data: [DONE]\n\n"

        except Exception as e:
            yield f"data: ERROR: {str(e)}\n\n"
            yield "data: [DONE]\n\n"
    
    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"  # prevents nginx buffering
        }
    )


@app.get("/health")
async def health():
    return {"status": "healthy", "chunks_loaded": len(retriever.chunks)}