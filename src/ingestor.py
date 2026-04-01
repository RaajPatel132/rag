# src/ingestor.py
import arxiv
import fitz  # pymupdf
import os
import hashlib
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_chroma import Chroma
from langchain_huggingface import HuggingFaceEmbeddings

from dotenv import load_dotenv

load_dotenv()

# Using HuggingFace embeddings — free, no API key needed
embeddings = HuggingFaceEmbeddings(
    model_name="sentence-transformers/all-MiniLM-L6-v2"
)

# Text splitter — semantic chunking with overlap
splitter = RecursiveCharacterTextSplitter(
    chunk_size=512,        # ~512 tokens per chunk
    chunk_overlap=64,      # 64 token overlap between chunks
    separators=["\n\n", "\n", ".", " "]  # split on natural boundaries
)

def fetch_papers(query: str, max_papers: int = 5) -> list[dict]:
    """Fetch papers from ArXiv and extract text"""
    print(f"Fetching {max_papers} papers for: '{query}'")
    
    client = arxiv.Client()
    search = arxiv.Search(
        query=query,
        max_results=max_papers,
        sort_by=arxiv.SortCriterion.Relevance
    )
    
    papers = []
    for result in client.results(search):
        print(f"Processing: {result.title[:60]}...")
        
        # Download PDF to temp location
        pdf_path = f"/tmp/{result.entry_id.split('/')[-1]}.pdf"
        result.download_pdf(filename=pdf_path)
        
        # Extract text from PDF
        text = extract_text_from_pdf(pdf_path)
        
        if text:
            papers.append({
                "title": result.title,
                "authors": ", ".join(a.name for a in result.authors[:3]),
                "summary": result.summary,
                "url": result.entry_id,
                "text": text
            })
        
        # Cleanup
        os.remove(pdf_path)
    
    print(f"Successfully processed {len(papers)} papers")
    return papers

def extract_text_from_pdf(pdf_path: str) -> str:
    """Extract clean text from PDF"""
    try:
        doc = fitz.open(pdf_path)
        text = ""
        for page in doc:
            text += page.get_text()
        doc.close()
        
        # Basic cleaning
        text = " ".join(text.split())  # normalize whitespace
        return text
    except Exception as e:
        print(f"Error extracting PDF: {e}")
        return ""

def ingest_papers(query: str, max_papers: int = 5) -> Chroma:
    """Full ingestion pipeline — fetch, chunk, embed, store"""
    
    # Fetch papers
    papers = fetch_papers(query, max_papers)
    
    if not papers:
        raise ValueError("No papers fetched successfully")
    
    # Chunk all papers
    all_chunks = []
    all_metadata = []
    
    for paper in papers:
        chunks = splitter.split_text(paper['text'])
        
        for i, chunk in enumerate(chunks):
            all_chunks.append(chunk)
            all_metadata.append({
                "title": paper['title'],
                "authors": paper['authors'],
                "url": paper['url'],
                "chunk_id": i,
                "source": "arxiv"
            })
    
    print(f"Total chunks created: {len(all_chunks)}")
    
    # Store in ChromaDB
    vectorstore = Chroma.from_texts(
        texts=all_chunks,
        embedding=embeddings,
        metadatas=all_metadata,
        persist_directory="./chroma_db"
    )
    
    print("Papers ingested into ChromaDB successfully!")
    return vectorstore

if __name__ == "__main__":
    # Test ingestion
    vectorstore = ingest_papers(
        query="RAG retrieval augmented generation LLM",
        max_papers=3
    )
    
    # Quick test search
    results = vectorstore.similarity_search("What is RAG?", k=3)
    for r in results:
        print(f"\nChunk from: {r.metadata['title'][:50]}")
        print(f"Text: {r.page_content[:150]}...")