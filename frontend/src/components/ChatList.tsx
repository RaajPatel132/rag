import { useEffect, useMemo, useState } from "react";
import { useStore } from "../state/store";
import { CorpusList } from "./CorpusList";

function relTime(ts: number): string {
  const diff = (Date.now() - ts) / 1000;
  if (diff < 60)        return "just now";
  if (diff < 3600)      return `${Math.floor(diff / 60)}m`;
  if (diff < 86400)     return `${Math.floor(diff / 3600)}h`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d`;
  return `${Math.floor(diff / 86400 / 7)}w`;
}

export function ChatList() {
  const chats          = useStore(s => s.chats);
  const activeId       = useStore(s => s.activeChatId);
  const selectChat     = useStore(s => s.selectChat);
  const newChat        = useStore(s => s.newChat);
  const removeChat     = useStore(s => s.removeChat);
  const isStreaming    = useStore(s => s.isStreaming);
  const railTab        = useStore(s => s.railTab);
  const setRailTab     = useStore(s => s.setRailTab);
  const chatsLoading   = useStore(s => s.chatsLoading);
  const chatsError     = useStore(s => s.chatsError);
  const refreshChats   = useStore(s => s.refreshChats);
  const docCount       = useStore(s => s.documents.length);
  const health         = useStore(s => s.health);

  const [query, setQuery] = useState("");

  useEffect(() => { refreshChats(); }, [refreshChats]);

  const filtered = useMemo(() => {
    if (!query.trim()) return chats;
    const q = query.toLowerCase();
    return chats.filter(c =>
      c.title.toLowerCase().includes(q) ||
      c.preview.toLowerCase().includes(q),
    );
  }, [chats, query]);

  return (
    <aside className="shell-aside">
      <div className="aside-tabs">
        <button
          className={`aside-tab${railTab === "threads" ? " active" : ""}`}
          onClick={() => setRailTab("threads")}
        >
          <span className="tab-label">Threads</span>
          <span className="tab-count">{chats.length}</span>
        </button>
        <button
          className={`aside-tab${railTab === "corpus" ? " active" : ""}`}
          onClick={() => setRailTab("corpus")}
        >
          <span className="tab-label">Corpus</span>
          <span className="tab-count">{docCount}</span>
        </button>
      </div>

      {railTab === "threads" ? (
        <>
          <div className="aside-head bare">
            <button className="new-thread" onClick={newChat}>＋ new thread</button>
          </div>
          <div className="aside-search">
            <input
              type="search"
              placeholder="⌕  search threads…"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </div>

          <div className="chats">
            {chatsLoading && chats.length === 0 && (
              <div className="aside-empty">loading sessions…</div>
            )}
            {chatsError && (
              <div className="aside-empty error">{chatsError}</div>
            )}
            {!chatsLoading && !chatsError && filtered.length === 0 && (
              <div className="aside-empty">
                {query ? "no threads match." : "no threads yet — start one below."}
              </div>
            )}

            {filtered.map(c => (
              <div
                key={c.id}
                className={`chat-row${c.id === activeId ? " active" : ""}`}
                onClick={() => selectChat(c.id)}
              >
                <div className="chat-row-top">
                  <div className="cr-title">{c.title}</div>
                  <div className="cr-actions">
                    <span className="cr-ts">{relTime(c.createdAt)}</span>
                    <button
                      className="cr-delete"
                      title="delete thread"
                      onClick={e => {
                        e.stopPropagation();
                        if (confirm(`Delete "${c.title}"?`)) removeChat(c.id);
                      }}
                    >×</button>
                  </div>
                </div>
                <div className="cr-prev">{c.preview}</div>
                <div className="cr-meta">
                  <span>{c.totals.turns} turns</span>
                  <span>{c.totals.tokens.toLocaleString()} tok</span>
                  {c.id === activeId && isStreaming && (
                    <span className="cr-pill">● streaming</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <CorpusList />
      )}

      <div className="aside-foot">
        <span>
          <span className={`dot ${health.api ? "" : "off"}`} />
          api {health.api ? "" : "off"}
        </span>
        <span>
          <span className={`dot ${health.db ? "" : "off"}`} />
          db {health.db ? "" : "off"}
        </span>
      </div>
    </aside>
  );
}
