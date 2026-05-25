import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useStore } from "../state/store";

export function Composer() {
  const [text, setText] = useState("");
  const sendMessage = useStore(s => s.sendMessage);
  const isStreaming = useStore(s => s.isStreaming);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 220) + "px";
  }, [text]);

  const submit = async () => {
    const t = text.trim();
    if (!t || isStreaming) return;
    setText("");
    await sendMessage(t);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="composer-wrap">
      <form
        className="composer"
        onSubmit={e => { e.preventDefault(); submit(); }}
      >
        <div className="composer-box">
          <textarea
            ref={ref}
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={onKey}
            placeholder="Pose your question to the corpus…  ⏎ to send"
            rows={1}
          />
          <button
            type="submit"
            className={`send-btn${isStreaming ? " busy" : ""}`}
            disabled={!text.trim() || isStreaming}
            aria-label="Send"
            title={isStreaming ? "streaming…" : "send"}
          >
            {isStreaming
              ? <Spinner />
              : <ArrowGlyph />
            }
          </button>
        </div>

        <div className="composer-foot">
          <div className="composer-tools">
            <label className="tool-toggle"><input type="checkbox" defaultChecked /> hybrid</label>
            <label className="tool-toggle"><input type="checkbox" defaultChecked /> rerank</label>
            <label className="tool-toggle"><input type="checkbox" defaultChecked /> hyde</label>
            <label className="tool-toggle"><input type="checkbox" /> verbose-trace</label>
          </div>
          <div>
            <span>⌘↩ send</span>
            <span style={{ marginLeft: 14 }}>esc · stop</span>
          </div>
        </div>
      </form>
    </div>
  );
}

function ArrowGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="19" x2="12" y2="5" />
      <polyline points="5 12 12 5 19 12" />
    </svg>
  );
}

function Spinner() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}
