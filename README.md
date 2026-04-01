# 🔍 RAG Research Assistant

A production-ready **Retrieval Augmented Generation (RAG)** system that ingests research papers from ArXiv and answers questions grounded in their content — with streaming, hybrid retrieval, reranking, and automated RAGAS evaluation.

---

## 🏗️ Architecture

```
User Query
    │
    ▼
┌─────────────────────────────────────────────┐
│              FastAPI Server                 │
│         /ask  |  /ask/stream                │
└───────────────────┬─────────────────────────┘
                    │
                    ▼
┌─────────────────────────────────────────────┐
│           LangGraph Pipeline                │
│  ┌──────────┐ ┌──────────┐ ┌────────────┐  │
│  │Retrieval │→│Generation│→│ Citations  │  │
│  │  Node    │ │  Node    │ │   Node     │  │
│  └──────────┘ └──────────┘ └────────────┘  │
└───────────────────┬─────────────────────────┘
                    │
                    ▼
┌─────────────────────────────────────────────┐
│           Hybrid Retriever                  │
│  ┌──────────────┐   ┌──────────────────┐   │
│  │  Vector      │   │  BM25 Keyword    │   │
│  │  Search      │   │  Search          │   │
│  │ (ChromaDB)   │   │  (rank_bm25)     │   │
│  └──────┬───────┘   └────────┬─────────┘   │
│         └──────────┬──────────┘             │
│                    ▼                        │
│          Cohere Reranker (top-5)            │
└─────────────────────────────────────────────┘
                    │
                    ▼
┌─────────────────────────────────────────────┐
│           Google Gemini LLM                 │
│       (gemini-2.5-flash / streaming)        │
└─────────────────────────────────────────────┘
```

---

## ✨ Features

| Feature | Details |
|---|---|
| 📄 **Data Source** | ArXiv papers fetched and parsed via PyMuPDF |
| 🧩 **Chunking** | Recursive text splitter (512 tokens, 64 overlap) |
| 🗄️ **Vector Store** | ChromaDB with HuggingFace embeddings (`all-MiniLM-L6-v2`) |
| 🔍 **Retrieval** | Hybrid BM25 + vector search → Cohere reranking |
| 🤖 **LLM** | Google Gemini (`gemini-2.5-flash`) |
| 🔗 **Pipeline** | LangGraph state graph (Retrieve → Generate → Cite) |
| ⚡ **Streaming** | Server-Sent Events (SSE) via `/ask/stream` |
| 📊 **Evaluation** | RAGAS metrics — Faithfulness, Relevancy, Precision, Recall |

---

## 🚀 Quick Start

### 1. Clone the Repository

```bash
git clone https://github.com/RaajPatel132/rag.git
cd rag
```

### 2. Create a Virtual Environment

```bash
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
```

### 3. Install Dependencies

```bash
pip install -r requirements.txt
```

### 4. Configure Environment Variables

```bash
cp .env.example .env
```

Edit `.env` and fill in your API keys:

```env
GOOGLE_API_KEY=your_google_gemini_api_key
COHERE_API_KEY=your_cohere_api_key
```

- **Google Gemini API Key** → [Google AI Studio](https://aistudio.google.com/app/apikey)
- **Cohere API Key** → [Cohere Dashboard](https://dashboard.cohere.com/api-keys)

---

## 📥 Ingest Papers

Before querying, ingest research papers from ArXiv into ChromaDB:

```bash
python -m src.ingestor
```

This will:
1. Search ArXiv for RAG-related papers
2. Download and parse PDFs
3. Chunk text into 512-token segments
4. Embed with `sentence-transformers/all-MiniLM-L6-v2`
5. Store in local ChromaDB (`./chroma_db/`)

You can customize the query and number of papers in `src/ingestor.py`:

```python
vectorstore = ingest_papers(
    query="RAG retrieval augmented generation LLM",
    max_papers=5  # adjust as needed
)
```

---

## 🖥️ Run the API Server

```bash
uvicorn app:app --reload
```

The server starts at `http://localhost:8000`.

---

## 📡 API Endpoints

### `POST /ask` — Standard Response

Returns a complete JSON response.

```bash
curl -X POST http://localhost:8000/ask \
  -H "Content-Type: application/json" \
  -d '{"question": "What are the main challenges in RAG systems?"}'
```

**Response:**
```json
{
  "question": "What are the main challenges in RAG systems?",
  "answer": "RAG systems face several key challenges including...",
  "citations": [
    "[1] Relevance: 0.9821 — Security vulnerabilities allow attackers...",
    "[2] Relevance: 0.9654 — Regulatory compliance requirements..."
  ]
}
```

---

### `POST /ask/stream` — Streaming Response (SSE)

Streams tokens in real-time via Server-Sent Events.

```bash
curl -X POST http://localhost:8000/ask/stream \
  -H "Content-Type: application/json" \
  -d '{"question": "How does RAG improve LLM accuracy?"}' \
  --no-buffer
```

Tokens stream as `data: <token>` events, ending with `data: [DONE]`.

---

### `GET /health` — Health Check

```bash
curl http://localhost:8000/health
```

```json
{
  "status": "healthy",
  "chunks_loaded": 1247
}
```

---

## 📊 Evaluate with RAGAS

Run the automated evaluation suite to measure RAG quality:

```bash
python evaluate.py
```

**Example Output:**
```
==================================================
RAGAS EVALUATION RESULTS
==================================================
Faithfulness:      0.8923
Answer Relevancy:  0.9145
Context Precision: 0.8567
Context Recall:    0.8234
==================================================
Overall Score:     0.8717
```

### Metrics Explained

| Metric | What It Measures |
|---|---|
| **Faithfulness** | Is the answer grounded in the retrieved context? (no hallucinations) |
| **Answer Relevancy** | Does the answer actually address the question asked? |
| **Context Precision** | Are the retrieved chunks relevant to the question? |
| **Context Recall** | Does the retrieved context cover the reference answer? |

---

## 🗂️ Project Structure

```
rag/
├── app.py              # FastAPI server — /ask, /ask/stream, /health
├── evaluate.py         # RAGAS evaluation pipeline
├── requirements.txt    # Python dependencies
├── .env.example        # Environment variable template
├── chroma_db/          # Persisted vector database (auto-generated)
└── src/
    ├── ingestor.py     # ArXiv fetcher, PDF parser, ChromaDB ingestion
    ├── retriever.py    # Hybrid retriever (BM25 + vector + Cohere rerank)
    └── pipeline.py     # LangGraph state graph (3-node RAG pipeline)
```

---

## 🛠️ Tech Stack

| Component | Technology |
|---|---|
| **API Framework** | [FastAPI](https://fastapi.tiangolo.com/) |
| **LLM** | [Google Gemini](https://ai.google.dev/) via LangChain |
| **Vector DB** | [ChromaDB](https://www.trychroma.com/) |
| **Embeddings** | [HuggingFace](https://huggingface.co/) `all-MiniLM-L6-v2` |
| **Reranker** | [Cohere Rerank](https://cohere.com/rerank) |
| **Keyword Search** | [BM25 (rank_bm25)](https://github.com/dorianbrown/rank_bm25) |
| **Pipeline** | [LangGraph](https://langchain-ai.github.io/langgraph/) |
| **PDF Parsing** | [PyMuPDF (fitz)](https://pymupdf.readthedocs.io/) |
| **ArXiv Client** | [arxiv](https://pypi.org/project/arxiv/) |
| **Evaluation** | [RAGAS](https://docs.ragas.io/) |

---

## ⚙️ Configuration

| Variable | Description | Required |
|---|---|---|
| `GOOGLE_API_KEY` | Google Gemini API key for LLM inference | ✅ Yes |
| `COHERE_API_KEY` | Cohere API key for reranking | ✅ Yes |

---

## 📝 License

This project is open source and available under the [MIT License](LICENSE).
