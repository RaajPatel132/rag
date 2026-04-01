# evaluate.py
import os
from datasets import Dataset
from ragas import evaluate
from ragas.metrics import (
    faithfulness,
    answer_relevancy,
    context_precision,
    context_recall
)
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_huggingface import HuggingFaceEmbeddings
from ragas.llms import LangchainLLMWrapper
from ragas.embeddings import LangchainEmbeddingsWrapper
from src.retriever import load_retriever
from dotenv import load_dotenv
import numpy as np

load_dotenv()

# Test questions about RAG — things we know our papers cover
TEST_DATA = [
    {
        "question": "What are the main challenges in RAG systems?",
        "reference": "Main challenges include security vulnerabilities, regulatory compliance, architectural tradeoffs, and integration of safety mechanisms."
    },
    {
        "question": "How does retrieval augmented generation improve LLM accuracy?",
        "reference": "RAG improves accuracy by grounding LLM responses in retrieved context, reducing hallucinations and providing up-to-date information."
    },
    {
        "question": "What are the security vulnerabilities in RAG systems?",
        "reference": "RAG systems are vulnerable to data poisoning attacks during ingestion, with frameworks like BadRAG showing that injecting few malicious passages can cause high attack success rates."
    },
    {
        "question": "What metrics are used to evaluate RAG systems?",
        "reference": "Common metrics include Exact Match, F1-Score, and LLM-as-Judge Accuracy for measuring retrieval and generation quality."
    },
]

def run_evaluation():
    references = []

    print("Loading retriever...")
    retriever = load_retriever()
    
    # Build evaluation dataset
    questions = []
    answers = []
    contexts = []
    
    
    # Import pipeline
    from src.pipeline import build_pipeline
    from langchain_google_genai import ChatGoogleGenerativeAI
    from langchain_core.messages import HumanMessage, SystemMessage
    
    llm = ChatGoogleGenerativeAI(
        model="gemini-2.5-flash",
        google_api_key=os.getenv("GOOGLE_API_KEY")
    )
    
    for item in TEST_DATA:
        question = item['question']
        print(f"Processing: {question[:50]}...")
        
        chunks = retriever.retrieve(question, top_k=5)
        context_texts = [c['text'] for c in chunks]
        
        context = "\n\n".join([
            f"[Source {i+1}]: {chunk}"
            for i, chunk in enumerate(context_texts)
        ])
        
        messages = [
            SystemMessage(content="""You are a research assistant. 
            Answer ONLY based on the provided context."""),
            HumanMessage(content=f"Context:\n{context}\n\nQuestion: {question}")
        ]
        
        response = llm.invoke(messages)
        
        if isinstance(response.content, list):
            answer = " ".join(
                block['text'] for block in response.content
                if isinstance(block, dict) and 'text' in block
            )
        else:
            answer = response.content
        
        questions.append(question)
        answers.append(answer)
        contexts.append(context_texts)
        references.append(item['reference'])  # add this

   
    
    # Build RAGAS dataset
    eval_dataset = Dataset.from_dict({
        "question": questions,
        "answer": answers,
        "contexts": contexts,
        "reference": references,  # add this
    })

    
    # Configure RAGAS to use Gemini
    gemini_llm = LangchainLLMWrapper(ChatGoogleGenerativeAI(
        model="gemini-2.5-flash",
        google_api_key=os.getenv("GOOGLE_API_KEY")
    ))
    
    hf_embeddings = LangchainEmbeddingsWrapper(HuggingFaceEmbeddings(
        model_name="sentence-transformers/all-MiniLM-L6-v2"
    ))
    
    # Run RAGAS evaluation
    print("\nRunning RAGAS evaluation...")
    results = evaluate(
        dataset=eval_dataset,
        metrics=[
            faithfulness,
            answer_relevancy,
            context_precision,
            context_recall
        ],
        llm=gemini_llm,
        embeddings=hf_embeddings
    )
    
    # Print results
    print("\n" + "="*50)
    print("RAGAS EVALUATION RESULTS")
    print("="*50)

    def get_score(val):
        if isinstance(val, list):
            return float(np.mean([v for v in val if v is not None]))
        return float(val)

    faithfulness_score = get_score(results['faithfulness'])
    relevancy_score = get_score(results['answer_relevancy'])
    precision_score = get_score(results['context_precision'])
    recall_score = get_score(results['context_recall'])

    print(f"Faithfulness:      {faithfulness_score:.4f}")
    print(f"Answer Relevancy:  {relevancy_score:.4f}")
    print(f"Context Precision: {precision_score:.4f}")
    print(f"Context Recall:    {recall_score:.4f}")
    print("="*50)

    avg = (faithfulness_score + relevancy_score + precision_score + recall_score) / 4
    print(f"Overall Score:     {avg:.4f}")
    
    return results

if __name__ == "__main__":
    run_evaluation()