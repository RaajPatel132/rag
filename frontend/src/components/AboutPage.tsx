import { useEffect, useState, useRef } from "react";
import { useStore } from "../state/store";

type SectionKey = "intro" | "transform" | "storage" | "memory" | "fusion" | "stream";

interface SidebarNode {
  id: SectionKey;
  num: string;
  label: string;
  color: string;
}

const SIDEBAR_NODES: SidebarNode[] = [
  { id: "intro", num: "00", label: "Overview", color: "var(--c-context)" },
  { id: "transform", num: "01", label: "Query Transform", color: "var(--c-transform)" },
  { id: "storage", num: "02", label: "Vector DB Layer", color: "var(--c-vector)" },
  { id: "memory", num: "03", label: "Sliding Memory", color: "var(--c-embed)" },
  { id: "fusion", num: "04", label: "RRF & Reranking", color: "var(--c-fuse)" },
  { id: "stream", num: "05", label: "SSE Streaming", color: "var(--c-generate)" },
];

const PRESETS = [
  {
    title: "Cosine Botttleneck",
    query: "Why does pure cosine vector distance fail on exact keywords?",
    hyde: "Cosine distance fails in dense spaces on technical keywords because it prioritizes global conceptual angles over exact lexical overlaps. Two documents discussing distinct frameworks using identical terms (e.g. 'SimpleConnectionPool') might have high cosine distances due to divergent contextual descriptions, whereas they share critical exact identifiers. Lexical overlap metrics like BM25 capture these specific constraints...",
    subs: [
      "1. High-dimensional vector angle collisions in pgvector",
      "2. Lexical keyword failures in dense cosine comparisons",
      "3. Contextual divergence bottlenecks in semantic indexing"
    ]
  },
  {
    title: "Rank Fusion Merge",
    query: "Reciprocal Rank Fusion vs Cohere Cross-Encoder Rerank",
    hyde: "Reciprocal Rank Fusion (RRF) performs a rank-based merge robust to distribution scaling drift between vector cosine scores and full-text keyword scores. However, it operates blindly on rank positions. A Cross-Encoder Reranker, such as Cohere, resolves this by running deep query-candidate self-attention simultaneously, computing actual semantic relevance rather than index positions...",
    subs: [
      "1. Distribution scaling bounds in RRF rank merge",
      "2. Query-candidate self-attention mapping in Cross-Encoder",
      "3. Optimization latency tradeoffs in Cohere Rerank english-v3"
    ]
  }
];

export function AboutPage({ onClose }: { onClose: () => void }) {
  const [activeSection, setActiveSection] = useState<SectionKey>("intro");

  // --- Dynamic System Config from Zustand Store ---
  const config = useStore((s) => s.config);
  const llmModel = config?.llm.model ?? "gpt-5.4";
  const backupModel = config?.llm.backup_model ?? "gpt-4o-mini";
  const embeddingModel = config?.embedding.model ?? "text-embedding-3-small";
  const embeddingDim = config?.embedding.dim ?? 1536;
  const rerankModel = config?.rerank.model ?? "rerank-english-v3.0";

  // --- Interactive States ---
  // 00: Ping Simulator
  const [pinging, setPinging] = useState(false);
  const [pingAPI, setPingAPI] = useState<number | string>("—");
  const [pingDB, setPingDB] = useState<number | string>("—");
  const [pingLLM, setPingLLM] = useState<number | string>("—");

  // 01: HyDE Transform preset selection
  const [presetIdx, setPresetIdx] = useState(0);

  // 02: Cosine Vector Angle Slider
  const [vectorAngle, setVectorAngle] = useState(45); // degrees

  // 03: Budget Simulator sliding window
  const [simMessages, setSimMessages] = useState<({ role: string; content: string; tokens: number })[]>([
    { role: "system", content: "You are a technical RAG assistant...", tokens: 150 },
    { role: "summary", content: "Earlier summary: Discussed connection pooling.", tokens: 80 },
    { role: "user", content: "Explain hybrid search.", tokens: 120 }
  ]);
  const [simAccumulator, setSimAccumulator] = useState(350);
  const [simLimitBreached, setSimLimitBreached] = useState(false);

  // 04: RRF Constant Playground
  const [rrfK, setRrfK] = useState(60);

  // 05: SSE Frame terminal debugger
  const [sseIndex, setSseIndex] = useState(0);
  const [sseTerminal, setSseTerminal] = useState<{ ev: string; data: string }[]>([]);
  const terminalEndRef = useRef<HTMLDivElement>(null);

  // IntersectionObserver to auto-highlight sidebar on scroll
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id as SectionKey);
          }
        });
      },
      { root: null, rootMargin: "-20% 0px -60% 0px", threshold: 0.15 }
    );

    SIDEBAR_NODES.forEach((node) => {
      const el = document.getElementById(node.id);
      if (el) observer.observe(el);
    });

    return () => {
      SIDEBAR_NODES.forEach((node) => {
        const el = document.getElementById(node.id);
        if (el) observer.unobserve(el);
      });
    };
  }, []);

  // auto scroll SSE terminal
  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [sseTerminal]);

  const scrollToSection = (id: SectionKey) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth" });
  };

  const getActiveColor = () => {
    const current = SIDEBAR_NODES.find(n => n.id === activeSection);
    return current ? current.color : "var(--c-context)";
  };

  // --- Ping Simulator trigger ---
  const triggerPing = () => {
    if (pinging) return;
    setPinging(true);
    setPingAPI("...");
    setPingDB("...");
    setPingLLM("...");

    setTimeout(() => { setPingAPI(12); }, 300);
    setTimeout(() => { setPingDB(4); }, 650);
    setTimeout(() => {
      setPingLLM(184);
      setPinging(false);
    }, 1100);
  };

  // --- Sliding window budget adder ---
  const addSimMessage = () => {
    const userTokens = 400 + Math.floor(Math.random() * 200);
    const asstTokens = 500 + Math.floor(Math.random() * 300);
    
    const newMsgs = [
      ...simMessages,
      { role: "user", content: `New query payload...`, tokens: userTokens },
      { role: "assistant", content: `New structured assistant answer...`, tokens: asstTokens }
    ];

    const total = newMsgs.reduce((acc, curr) => acc + curr.tokens, 0);
    setSimMessages(newMsgs);
    setSimAccumulator(total);

    if (total > 3000) {
      setSimLimitBreached(true);
    }
  };

  const triggerSimSummary = () => {
    setSimLimitBreached(false);
    // compress all but last two active items into summary
    const activeToKeep = simMessages.slice(-2);
    const compressedSummaryTokens = 120;
    
    setSimMessages([
      { role: "system", content: "You are a technical RAG assistant...", tokens: 150 },
      { role: "summary", content: "Summary updated with condensed threads...", tokens: compressedSummaryTokens },
      ...activeToKeep
    ]);

    const total = 150 + compressedSummaryTokens + activeToKeep.reduce((acc, curr) => acc + curr.tokens, 0);
    setSimAccumulator(total);
  };

  // --- RRF Fusion playground calculations ---
  const getRrfCandidates = () => {
    const candidates = [
      { name: "Candidate Alpha", keyword: 1, vector: 12 },
      { name: "Candidate Beta", keyword: 10, vector: 1 },
      { name: "Candidate Gamma", keyword: 3, vector: 3 }
    ];

    const fused = candidates.map(c => {
      const br = c.keyword;
      const vr = c.vector;
      const score = (1 / (rrfK + br)) + (1 / (rrfK + vr));
      return { ...c, score };
    });

    return fused.sort((a, b) => b.score - a.score);
  };

  // --- SSE Debugger terminal controls ---
  const SSE_EVENTS_LIST = [
    { ev: "turn.start", data: `{"turn_id": "t_17150...", "chat_id": 42}` },
    { ev: "stage.start", data: `{"stage": "transform"}` },
    { ev: "query.transform", data: `{"original": "RRF vs Rerank", "hyde": "Hypothetical...", "sub_queries": ["...", "..."]}` },
    { ev: "stage.start", data: `{"stage": "vector"}` },
    { ev: "retrieve.vector", data: `{"latency_ms": 16, "results": [{"id": "doc1", "score": 0.882}]}` },
    { ev: "stage.start", data: `{"stage": "generate"}` },
    { ev: "generate.delta", data: `{"delta": "Reciprocal"}` },
    { ev: "generate.delta", data: `{"delta": " Rank"}` },
    { ev: "generate.done", data: `{"tokens_in": 1280, "tokens_out": 240, "cost_usd": 0.0056}` }
  ];

  const stepSseStream = () => {
    if (sseIndex >= SSE_EVENTS_LIST.length) {
      setSseTerminal([]);
      setSseIndex(0);
      return;
    }
    const nextEvent = SSE_EVENTS_LIST[sseIndex];
    setSseTerminal([...sseTerminal, nextEvent]);
    setSseIndex(sseIndex + 1);
  };

  // --- Cosine Slider Angles ---
  const cosValue = Math.cos((vectorAngle * Math.PI) / 180).toFixed(4);

  return (
    <div className="about-overlay">
      <header className="about-header">
        <div className="about-brand">
          <h2 className="title">RAG <span>Codex</span> System Architecture</h2>
          <span className="tag">tactical blueprint playground v2.1</span>
        </div>
        <button className="about-close-btn" onClick={onClose}>
          ← Close Blueprint
        </button>
      </header>

      <div className="about-pane-layout">
        <aside className="about-sidebar">
          <div className="about-sidebar-line" />
          {SIDEBAR_NODES.map((node) => (
            <button
              key={node.id}
              className={`about-sidebar-node${activeSection === node.id ? " active" : ""}`}
              style={{ ["--node-c" as any]: node.color }}
              onClick={() => scrollToSection(node.id)}
            >
              <div className="dot" />
              <span className="num">{node.num}</span>
              <span className="name">{node.label}</span>
            </button>
          ))}
        </aside>

        <div className="about-scroll-pane">
          {/* 00. OVERVIEW */}
          <section id="intro" className="blueprint-section blueprint-full">
            <div className="blueprint-card" style={{ borderLeft: `4px solid ${getActiveColor()}` }}>
              <h3>Architecture Overview</h3>
              <p>
                Welcome to the **RAG Codex Architectural Playground**. This interactive scroll chain lays out every line of code, technical decision, and mathematical formula operating under your application hood.
              </p>
              <p>
                RAG Codex is built **entirely from scratch**—specifically bypassing bloated orchestration libraries (like LangChain or LlamaIndex) in favor of vanilla Python, SQL, and Server-Sent Events (SSE). This framework-less model grants us complete observability, predictable execution times, and maximum relational efficiency.
              </p>
              <div className="blueprint-meta-list" style={{ marginTop: 10 }}>
                <div className="blueprint-meta-item">
                  <span className="label">Primary LLM</span>
                  <span className="value" style={{ color: "var(--c-generate)", fontStyle: "italic", fontWeight: "bold" }}>
                    {llmModel}
                  </span>
                </div>
                <div className="blueprint-meta-item">
                  <span className="label">Backup LLM</span>
                  <span className="value" style={{ fontStyle: "italic" }}>
                    {backupModel}
                  </span>
                </div>
                <div className="blueprint-meta-item">
                  <span className="label">Embedding</span>
                  <span className="value">
                    {embeddingModel} ({embeddingDim}-d)
                  </span>
                </div>
                <div className="blueprint-meta-item">
                  <span className="label">Rerank Node</span>
                  <span className="value">
                    {rerankModel}
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div className="blueprint-card">
                <div className="widget-title">
                  <span>Interactive Node latency checker</span>
                  <span className="mono">00 · PING</span>
                </div>
                <div className="ping-grid">
                  <div className="ping-card">
                    <div className="num" style={{ color: pingAPI === "..." ? "var(--c-transform)" : "var(--c-bm25)" }}>
                      {pingAPI === "..." ? "..." : pingAPI === "—" ? "—" : `${pingAPI}ms`}
                    </div>
                    <div className="label">FastAPI API</div>
                  </div>
                  <div className="ping-card">
                    <div className="num" style={{ color: pingDB === "..." ? "var(--c-transform)" : "var(--c-vector)" }}>
                      {pingDB === "..." ? "..." : pingDB === "—" ? "—" : `${pingDB}ms`}
                    </div>
                    <div className="label">Vector DB</div>
                  </div>
                  <div className="ping-card">
                    <div className="num" style={{ color: pingLLM === "..." ? "var(--c-transform)" : "var(--c-generate)" }}>
                      {pingLLM === "..." ? "..." : pingLLM === "—" ? "—" : `${pingLLM}ms`}
                    </div>
                    <div className="label">LLM Route</div>
                  </div>
                </div>
                <button className="ping-trigger-btn" onClick={triggerPing} disabled={pinging}>
                  {pinging ? "Matrix Pinging..." : "✦ Run System Ping"}
                </button>
              </div>
            </div>
          </section>

          {/* 01. QUERY TRANSFORM */}
          <section id="transform" className="blueprint-section blueprint-grid">
            <div className="blueprint-card" style={{ borderLeft: "4px solid var(--c-transform)" }}>
              <h3>Stage 01 · Query Transformation</h3>
              <p>
                Standard vector searching fails when the user query lacks dense overlap with document terms. RAG Codex bypasses this constraint by running two query expansion mechanisms in parallel:
              </p>
              <p>
                * **HyDE (Hypothetical Document Embeddings)**: Generates a plausible academic answer to the user query. We then embed this fake paragraph—matching conceptual structures in document pages far more effectively.
                * **Sub-queries**: Decomposes a single complex question into 3 self-contained sub-questions for thorough keyword indexing.
              </p>
              <div className="blueprint-code-panel">
                <div className="blueprint-code-header">
                  <span>Transform Sandbox Execution</span>
                  <span>TransformStage.tsx</span>
                </div>
                <pre className="blueprint-pre">
                  <code style={{ fontSize: 11 }}>{`# hyde query expansion:
"${PRESETS[presetIdx].query}"
↳ Embedded: "${PRESETS[presetIdx].hyde.slice(0, 100)}..."

# decomposed subqueries:
${PRESETS[presetIdx].subs.join("\n")}`}</code>
                </pre>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div className="blueprint-card">
                <div className="widget-title">
                  <span>HyDE transform sandbox</span>
                  <span className="mono">01 · SANDBOX</span>
                </div>
                <p style={{ fontSize: 13, color: "var(--muted)" }}>
                  Select a preset topic below to watch how the server expands a simple question into deep academic prose and distinct queries:
                </p>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {PRESETS.map((p, idx) => (
                    <button
                      key={p.title}
                      className="tool-toggle"
                      style={{ fontSize: 11, borderColor: presetIdx === idx ? "var(--c-transform)" : "var(--line)" }}
                      onClick={() => setPresetIdx(idx)}
                    >
                      <input type="checkbox" checked={presetIdx === idx} onChange={() => {}} />
                      {p.title}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 02. VECTOR DB LAYER */}
          <section id="storage" className="blueprint-section blueprint-grid">
            <div className="blueprint-card" style={{ borderLeft: "4px solid var(--c-vector)" }}>
              <h3>Stage 02 · Relational Schema & Vector Storage</h3>
              <p>
                Instead of spinning up an external vector database, RAG Codex uses **PostgreSQL + pgvector** to unify storage. This keeps documents, vectors, chats, and trace telemetry inside a single relational engine.
              </p>
              <p>
                To support hybrid searching, we maintain a generated `content_tsv` column on the chunks table. This updates automatically, letting us perform keyword matching via a Generalized Inverted Index (GIN).
              </p>
              <div className="blueprint-code-panel">
                <div className="blueprint-code-header">
                  <span>Unified DB Tables and Indices</span>
                  <span>connect.py</span>
                </div>
                <pre className="blueprint-pre">
                  <code>{`CREATE TABLE IF NOT EXISTS documents (
    id            SERIAL PRIMARY KEY,
    content       TEXT,
    embedding     vector(${embeddingDim}), -- OpenAI ${embeddingModel}
    content_tsv   tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED
);

CREATE INDEX IF NOT EXISTS idx_documents_fts ON documents USING GIN (content_tsv);`}</code>
                </pre>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div className="blueprint-card">
                <div className="widget-title">
                  <span>Vector Angle Cosine Calculator</span>
                  <span className="mono">02 · MATH</span>
                </div>
                <div className="vector-slider-wrap">
                  <div className="vector-angle-display">
                    {/* Dynamic Vector Angles representation */}
                    <svg width="100" height="100" viewBox="0 0 100 100" style={{ background: "var(--ink-2)", border: "1px solid var(--line)" }}>
                      <line x1="50" y1="90" x2="50" y2="10" stroke="var(--muted-2)" strokeDasharray="3,3" />
                      <line x1="10" y1="50" x2="90" y2="50" stroke="var(--muted-2)" strokeDasharray="3,3" />
                      
                      {/* Vector A (fixed) */}
                      <line x1="50" y1="50" x2="50" y2="15" stroke="var(--c-bm25)" strokeWidth="3" markerEnd="url(#arrow)" />
                      <text x="56" y="24" fill="var(--c-bm25)" fontSize="9" fontFamily="var(--mono)">[A]</text>
                      
                      {/* Vector B (sliding) */}
                      {(() => {
                        const rad = ((90 - vectorAngle) * Math.PI) / 180;
                        const x = 50 + 35 * Math.cos(rad);
                        const y = 50 - 35 * Math.sin(rad);
                        return (
                          <>
                            <line x1="50" y1="50" x2={x} y2={y} stroke="var(--c-vector)" strokeWidth="3" />
                            <text x={x + 4} y={y - 2} fill="var(--c-vector)" fontSize="9" fontFamily="var(--mono)">[B]</text>
                          </>
                        );
                      })()}
                      
                      <circle cx="50" cy="50" r="4" fill="var(--cream)" />
                    </svg>

                    <div>
                      <div style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--muted)" }}>Vector Angle:</div>
                      <div style={{ fontFamily: "var(--serif)", fontSize: 22, color: "var(--cream)", fontWeight: "bold" }}>
                        {vectorAngle}°
                      </div>
                      <div style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--muted)", marginTop: 6 }}>Cosine Similarity:</div>
                      <div style={{ fontFamily: "var(--mono)", fontSize: 16, color: "var(--c-vector)", fontWeight: "bold" }}>
                        {cosValue}
                      </div>
                    </div>
                  </div>

                  <input
                    type="range"
                    className="vector-slider-input"
                    min="0"
                    max="90"
                    value={vectorAngle}
                    onChange={(e) => setVectorAngle(Number(e.target.value))}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 03. SLIDING MEMORY */}
          <section id="memory" className="blueprint-section blueprint-grid">
            <div className="blueprint-card" style={{ borderLeft: "4px solid var(--c-embed)" }}>
              <h3>Stage 03 · Custom Sliding-Window Memory</h3>
              <p>
                Conversational agents quickly run out of context budget as history increases. RAG Codex solves this by measuring active tiktoken tokens and compressing old messages using a background LLM task.
              </p>
              <p>
                We traverse active chat messages **backward** starting from the latest. The moment our message token accumulator exceeds **3,000 tokens**, we flag that split index, concatenate everything older with the existing summary, and trigger a summarization.
              </p>
              <div className="blueprint-code-panel">
                <div className="blueprint-code-header">
                  <span>Sliding Window Token Accumulator</span>
                  <span>memory.py</span>
                </div>
                <pre className="blueprint-pre">
                  <code>{`# Calculate running limits backward using active model: ${llmModel}
for i in range(len(active_messages) - 1, -1, -1):
    msg_tokens = 4 + len(encoding.encode(msg.content or ""))
    if running_tokens + msg_tokens > MESSAGE_TOKEN_LIMIT:
        split_index = i
        break
    running_tokens += msg_tokens`}</code>
                </pre>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div className="blueprint-card">
                <div className="widget-title">
                  <span>Token Budget sliding simulator</span>
                  <span className="mono">03 · MEMORY</span>
                </div>
                <div className="budget-sim-card">
                  <div className="budget-sim-bar">
                    <div
                      className={`budget-sim-bar-fill${simAccumulator > 3000 ? " warning" : ""}`}
                      style={{ width: `${Math.min(100, (simAccumulator / 3000) * 100)}%` }}
                    />
                  </div>
                  
                  <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "var(--mono)", fontSize: 10 }}>
                    <span>Budget: {simAccumulator} / 3000 tokens</span>
                    <span style={{ color: simAccumulator > 3000 ? "var(--c-rerank)" : "var(--c-bm25)" }}>
                      {simAccumulator > 3000 ? "⚠️ BREACHED" : "● SAFE"}
                    </span>
                  </div>

                  <div className="budget-sim-list">
                    {simMessages.map((m, idx) => (
                      <div key={idx} className={`budget-sim-item ${m.role === "summary" ? "summary" : ""}`}>
                        <span>{m.role === "system" ? "⚙️ SYS" : m.role === "summary" ? "📜 SUM" : m.role === "user" ? "👤 USR" : "🤖 ASST"}</span>
                        <span>{m.tokens} tok</span>
                      </div>
                    ))}
                  </div>

                  <div style={{ display: "flex", gap: 10 }}>
                    <button className="budget-sim-btn" onClick={addSimMessage}>
                      ＋ Add Turn
                    </button>
                    {simLimitBreached && (
                      <button
                        className="budget-sim-btn"
                        style={{ borderColor: "var(--c-transform)", color: "var(--c-transform)" }}
                        onClick={triggerSimSummary}
                      >
                        ⚡ Trigger Summary
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 04. RRF & RERANKING */}
          <section id="fusion" className="blueprint-section blueprint-grid">
            <div className="blueprint-card" style={{ borderLeft: "4px solid var(--c-fuse)" }}>
              <h3>Stage 04 · Reciprocal Rank Fusion & Reranking</h3>
              <p>
                RAG Codex runs **sparse full-text keyword searches** and **dense semantic searches** in parallel. Since the scores of keyword rankings (ts_rank) and vector lookups (cosine) cannot be mathematically averaged, we convert them into ranks and merge them using **Reciprocal Rank Fusion (RRF)**.
              </p>
              <p>
                This rank-based fusion provides a single, robust list of candidates. The top 20 fused hits are then processed by Cohere's **Cross-Encoder Reranker** (`{rerankModel}`), bringing the absolute most relevant candidates to the front of the prompt window.
              </p>
              <div className="blueprint-code-panel">
                <div className="blueprint-code-header">
                  <span>Custom RRF rank merge math</span>
                  <span>pipeline.py</span>
                </div>
                <pre className="blueprint-pre">
                  <code>{`# Recalculate fusion live in playground
score = (1 / (k + rank_bm25)) + (1 / (k + rank_vec))`}</code>
                </pre>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div className="blueprint-card">
                <div className="widget-title">
                  <span>RRF constant playground</span>
                  <span className="mono">04 · FUSE</span>
                </div>
                <div className="rrf-slider-card">
                  <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "var(--mono)", fontSize: 10 }}>
                    <span>Fusion factor k = <strong>{rrfK}</strong></span>
                  </div>
                  <input
                    type="range"
                    className="vector-slider-input"
                    min="10"
                    max="100"
                    value={rrfK}
                    onChange={(e) => setRrfK(Number(e.target.value))}
                  />

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {getRrfCandidates().map((c, i) => (
                      <div key={c.name} className="rrf-slider-item">
                        <span style={{ fontFamily: "var(--serif)", fontStyle: "italic", fontSize: 14, color: "var(--muted-2)" }}>
                          {String(i + 1).padStart(2, "0")}
                        </span>
                        <span style={{ fontFamily: "var(--mono)", color: "var(--cream-dim)" }}>{c.name}</span>
                        <span className="badges">
                          <span className="badge bm" style={{ fontSize: 8 }}>B·{c.keyword}</span>
                          <span className="badge vc" style={{ fontSize: 8 }}>V·{c.vector}</span>
                        </span>
                        <span className="score">{c.score.toFixed(6)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 05. SSE STREAMING */}
          <section id="stream" className="blueprint-section blueprint-grid">
            <div className="blueprint-card" style={{ borderLeft: "4px solid var(--c-generate)" }}>
              <h3>Stage 05 · Server-Sent Events (SSE) Streaming</h3>
              <p>
                To provide a premium experience, RAG Codex streams details in real-time. By utilizing **Server-Sent Events (SSE)** over a single HTTP connection, every pipeline state transition is caught and rendered in the frontend visualizer.
              </p>
              <p>
                To prevent intermediates like Nginx or cloud proxies from buffering chunks (which breaks the stream flow), we force anti-buffering headers directly in the FastAPI response.
              </p>
              <div className="blueprint-code-panel">
                <div className="blueprint-code-header">
                  <span>FastAPI SSE Response Headers</span>
                  <span>api.py</span>
                </div>
                <pre className="blueprint-pre">
                  <code>{`headers={
    "Cache-Control":     "no-cache",
    "X-Accel-Buffering": "no", -- Force Nginx to flush packets
    "Connection":        "keep-alive",
}`}</code>
                </pre>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div className="blueprint-card">
                <div className="widget-title">
                  <span>SSE event packet step-debugger</span>
                  <span className="mono">05 · STREAM</span>
                </div>
                
                <div className="sse-terminal">
                  {sseTerminal.length === 0 && (
                    <div style={{ color: "var(--muted-2)", fontStyle: "italic" }}>
                      Terminal idle. Click button below to step through packets...
                    </div>
                  )}
                  {sseTerminal.map((line, idx) => (
                    <div key={idx} className="sse-terminal-line">
                      <span className="tag">event: {line.ev}</span>
                      <span className="data">data: {line.data}</span>
                    </div>
                  ))}
                  <div ref={terminalEndRef} />
                </div>

                <button className="sse-terminal-btn" onClick={stepSseStream}>
                  {sseIndex >= SSE_EVENTS_LIST.length ? "✦ Clear Console & Restart" : "✦ Step next SSE Packet"}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
