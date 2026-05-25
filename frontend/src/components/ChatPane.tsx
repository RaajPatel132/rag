import { useEffect, useRef } from "react";
import { useStore } from "../state/store";
import { Composer } from "./Composer";
import { Message } from "./Message";

const STARTERS = [
  { k: "audit", v: "How does reciprocal rank fusion combine retrievers?" },
  { k: "compare", v: "Cross-encoder vs bi-encoder rerank — when is each worth it?" },
  { k: "failure-mode", v: "What are the failure modes of pure vector retrieval?" },
  { k: "tactic", v: "When does HyDE outperform direct embedding of the query?" },
];

export function ChatPane() {
  const active        = useStore(s => s.chats.find(c => c.id === s.activeChatId));
  const renameActive  = useStore(s => s.renameActive);
  const sendMessage   = useStore(s => s.sendMessage);
  const isStreaming   = useStore(s => s.isStreaming);
  const llmModel      = useStore(s => s.config?.llm.model);

  const threadRef = useRef<HTMLDivElement>(null);

  // auto-scroll on new content
  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [active?.messages.length, active?.messages.at(-1)?.content.length]);

  const empty = !active || active.messages.length === 0;

  return (
    <section className="shell-main">
      <header className="pane-head">
        <div className="pane-head-title">
          <span className="brand">RAG <span className="amp">Codex</span></span>
          <span className="sep-dot" />
          <input
            className="chat-title"
            value={active?.title ?? "untitled"}
            onChange={e => renameActive(e.target.value)}
            spellCheck={false}
          />
        </div>
        <div className="pane-head-meta">
          <div className="headstat">
            <span className="k">turns</span>
            <span className="v">{active?.messages.filter(m => m.role === "user").length ?? 0}</span>
          </div>
          <div className="headstat">
            <span className="k">tokens</span>
            <span className="v">
              {sumTokens(active?.messages)}
              <span className="sub">tot</span>
            </span>
          </div>
          <div className="headstat">
            <span className="k">model</span>
            <span
              className="v"
              style={{ fontSize: 13, fontStyle: "italic", color: "var(--c-generate)" }}
              title={llmModel ?? "loading…"}
            >
              {llmModel ?? "—"}
            </span>
          </div>
        </div>
      </header>

      <div className="thread" ref={threadRef}>
        {empty ? (
          <div className="thread-empty">
            <div className="thread-empty-inner">
              <h2>Pose a question. <em>Watch the pipeline unfold.</em></h2>
              <p>
                Every assistant turn is dissected in flight — query rewrite, sparse
                and dense retrievers, fusion, rerank, prompt assembly, generation.
                Nothing is hidden.
              </p>
              <div className="starter-grid">
                {STARTERS.map(s => (
                  <button key={s.k} className="starter" onClick={() => sendMessage(s.v)} disabled={isStreaming}>
                    <span className="s-k">↳ {s.k}</span>
                    <span className="s-v">{s.v}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          active!.messages.map(m => <Message key={m.id} msg={m} />)
        )}
      </div>

      <Composer />
    </section>
  );
}

function sumTokens(msgs?: any[]): string {
  if (!msgs) return "0";
  const t = msgs.reduce((s, m) => s + (m.trace?.generate?.tokensIn ?? 0) + (m.trace?.generate?.tokensOut ?? 0), 0);
  return t.toLocaleString();
}
