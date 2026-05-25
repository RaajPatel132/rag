// Hand-picked Arxiv AI/ML papers for the ingestion dialog.
// First 5 are shown initially; the rest are queued to replace ones the user adds.

export type ArxivPaper = {
  id: string;        // arxiv id, e.g. "1706.03762"
  title: string;
  authors: string;   // "First, Second, Third et al."
  year: number;
  category: string;  // short label
  abstract: string;  // 1-2 sentence teaser
};

export const ARXIV_CATALOG: ArxivPaper[] = [
  // ── initial 5 ──
  {
    id: "1706.03762",
    title: "Attention Is All You Need",
    authors: "Vaswani, Shazeer, Parmar et al.",
    year: 2017, category: "transformers",
    abstract: "The Transformer — an architecture relying solely on attention mechanisms, dispensing with recurrence and convolutions entirely.",
  },
  {
    id: "2005.11401",
    title: "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks",
    authors: "Lewis, Perez, Piktus et al.",
    year: 2020, category: "rag",
    abstract: "A general-purpose fine-tuning recipe combining a pre-trained seq2seq model with a dense retriever over Wikipedia.",
  },
  {
    id: "2104.08663",
    title: "BEIR: A Heterogeneous Benchmark for Zero-Shot Information Retrieval",
    authors: "Thakur, Reimers, Rücklé et al.",
    year: 2021, category: "retrieval",
    abstract: "A benchmark of 18 datasets spanning domains and tasks, exposing the limits of dense retrievers in zero-shot settings.",
  },
  {
    id: "2310.11511",
    title: "Self-RAG: Learning to Retrieve, Generate and Critique",
    authors: "Asai, Wu, Wang, Sil, Hajishirzi",
    year: 2023, category: "rag",
    abstract: "An LLM that adaptively retrieves passages and critiques its own generations using reflection tokens.",
  },
  {
    id: "2212.10496",
    title: "Precise Zero-Shot Dense Retrieval Without Relevance Labels",
    authors: "Gao, Ma, Lin, Callan",
    year: 2022, category: "retrieval",
    abstract: "HyDE — generate a hypothetical answer, embed it, search with it. Decouples query language from corpus language.",
  },

  // ── pool that replaces consumed cards ──
  {
    id: "1810.04805",
    title: "BERT: Pre-training of Deep Bidirectional Transformers",
    authors: "Devlin, Chang, Lee, Toutanova",
    year: 2018, category: "transformers",
    abstract: "Bidirectional pre-training over masked tokens; one architecture, many downstream wins.",
  },
  {
    id: "2005.14165",
    title: "Language Models are Few-Shot Learners",
    authors: "Brown, Mann, Ryder et al.",
    year: 2020, category: "scaling",
    abstract: "GPT-3 — 175B parameters, in-context learning emerging from scale alone.",
  },
  {
    id: "2009.06732",
    title: "Dense Passage Retrieval for Open-Domain QA",
    authors: "Karpukhin, Oğuz, Min et al.",
    year: 2020, category: "retrieval",
    abstract: "Two-tower BERT encoder for passage retrieval; outperforms BM25 by a large margin on open-domain QA.",
  },
  {
    id: "1901.04085",
    title: "Passage Re-ranking with BERT",
    authors: "Nogueira, Cho",
    year: 2019, category: "retrieval",
    abstract: "Cross-encoder reranking of BM25 candidates — strong gains at the cost of latency proportional to k.",
  },
  {
    id: "2201.11903",
    title: "Chain-of-Thought Prompting Elicits Reasoning",
    authors: "Wei, Wang, Schuurmans et al.",
    year: 2022, category: "reasoning",
    abstract: "A handful of intermediate reasoning steps in the prompt unlock multi-step arithmetic and commonsense.",
  },
  {
    id: "2210.03629",
    title: "ReAct: Synergizing Reasoning and Acting in Language Models",
    authors: "Yao, Zhao, Yu et al.",
    year: 2022, category: "agents",
    abstract: "Interleave chain-of-thought traces with tool-call actions; agents that think and act in alternation.",
  },
  {
    id: "2106.09685",
    title: "LoRA: Low-Rank Adaptation of Large Language Models",
    authors: "Hu, Shen, Wallis et al.",
    year: 2021, category: "fine-tuning",
    abstract: "Inject trainable low-rank matrices into frozen attention weights; cheap, composable adaptation.",
  },
  {
    id: "2205.14135",
    title: "FlashAttention: Fast and Memory-Efficient Exact Attention",
    authors: "Dao, Fu, Ermon, Rudra, Ré",
    year: 2022, category: "systems",
    abstract: "Tile attention into SRAM and recompute; exact attention, dramatically faster wall-clock.",
  },
  {
    id: "2302.13971",
    title: "LLaMA: Open and Efficient Foundation Language Models",
    authors: "Touvron, Lavril, Izacard et al.",
    year: 2023, category: "open-models",
    abstract: "A family of 7B–65B models trained on public data, competitive with proprietary ones an order of magnitude larger.",
  },
  {
    id: "2203.15556",
    title: "Training Compute-Optimal Large Language Models",
    authors: "Hoffmann, Borgeaud, Mensch et al.",
    year: 2022, category: "scaling",
    abstract: "Chinchilla — models and tokens should scale together; most prior LLMs were under-trained.",
  },
  {
    id: "2203.02155",
    title: "Training Language Models to Follow Instructions with Human Feedback",
    authors: "Ouyang, Wu, Jiang et al.",
    year: 2022, category: "alignment",
    abstract: "InstructGPT — RLHF aligns model outputs to human preferences, often beating larger un-aligned baselines.",
  },
  {
    id: "2401.18059",
    title: "RAG vs Fine-Tuning: Pipelines, Tradeoffs and a Case Study",
    authors: "Balaguer, Benara, Cunha et al.",
    year: 2024, category: "rag",
    abstract: "A head-to-head of RAG and supervised fine-tuning on agriculture-domain QA; complementary, not competing.",
  },
  {
    id: "2103.00020",
    title: "Learning Transferable Visual Models from Natural Language Supervision",
    authors: "Radford, Kim, Hallacy et al.",
    year: 2021, category: "multimodal",
    abstract: "CLIP — contrastive pre-training over 400M image-text pairs; zero-shot transfer to dozens of vision tasks.",
  },
];
