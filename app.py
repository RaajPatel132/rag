# app.py
import os
import asyncio
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from dotenv import load_dotenv
from src.retriever import load_retriever
from src.pipeline import build_pipeline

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
            # First retrieve chunks
            chunks = retriever.retrieve(request.question, top_k=5)
            
            # Build context
            context = "\n\n".join([
                f"[Source {i+1}]: {chunk['text']}"
                for i, chunk in enumerate(chunks)
            ])
            
            from langchain_google_genai import ChatGoogleGenerativeAI
            from langchain_core.messages import HumanMessage, SystemMessage
            
            streaming_llm = ChatGoogleGenerativeAI(
                model="gemini-flash-latest",
                google_api_key=os.getenv("GOOGLE_API_KEY"),
                streaming=True
            )
            
            messages = [
                SystemMessage(content="""You are a research assistant. 
                Answer ONLY based on the provided context. 
                Never make up information."""),
                HumanMessage(content=f"""Context:
{context}

Question: {request.question}""")
            ]
            
            # Stream tokens
            async for chunk in streaming_llm.astream(messages):
                if chunk.content:
                    # Handle list or string content
                    if isinstance(chunk.content, list):
                        for block in chunk.content:
                            if isinstance(block, dict) and 'text' in block:
                                yield f"data: {block['text']}\n\n"
                    else:
                        yield f"data: {chunk.content}\n\n"
            
            # Send citations at end
            yield "data: \n\nSOURCES:\n\n"
            for i, chunk in enumerate(chunks):
                yield f"data: [{i+1}] {chunk['text'][:100]}...\n\n"
            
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