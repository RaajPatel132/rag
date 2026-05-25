import type { ReactNode } from "react";
import type { Message as M } from "../lib/types";
import { useStore } from "../state/store";
import { PipelineTheater } from "./PipelineTheater";
import { TraceStrip } from "./TraceStrip";

export function Message({ msg }: { msg: M }) {
  const isUser = msg.role === "user";
  const isStreaming = !isUser && msg.trace && msg.trace.totalLatencyMs == null;
  // Prefer the model id the server actually used for this turn (in the trace),
  // falling back to current /v1/config for messages without trace data.
  const liveModel  = useStore(s => s.config?.llm.model);
  const modelLabel = msg.trace?.generate?.model ?? liveModel ?? "model";

  return (
    <div className={`msg ${isUser ? "user" : "assistant"}`}>
      <div className="msg-gutter">
        <div className="msg-tag">{isUser ? "USER" : "MODEL"}</div>
        <div className="msg-rule" />
      </div>
      <div className="msg-body">
        <div className="msg-eyebrow">
          <span className="msg-role">{isUser ? "You" : `Assistant · ${modelLabel}`}</span>
          <span className="msg-ts">{fmtTs(msg.ts)}</span>
        </div>

        {/* assistant: show theater while streaming, strip when done */}
        {!isUser && msg.trace && (
          isStreaming
            ? <PipelineTheater trace={msg.trace} startTs={msg.ts} />
            : null
        )}

        <div className="msg-text">
          {renderContent(msg.content)}
          {isStreaming && <span style={{
            display: "inline-block", width: 8, height: 14, marginLeft: 2, verticalAlign: "-2px",
            background: "var(--c-generate)", animation: "caret 0.8s steps(2,end) infinite",
          }} />}
        </div>

        {!isUser && msg.trace && !isStreaming && (
          <TraceStrip trace={msg.trace} startTs={msg.ts} />
        )}
      </div>
    </div>
  );
}

function fmtTs(ts: number) {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 5);
}

function renderContent(text: string): ReactNode {
  if (!text) return null;
  // colorize [Cn] citations
  return text.split(/(\[C\d+\])/g).map((p, i) => {
    const m = p.match(/^\[C(\d+)\]$/);
    if (!m) return <span key={i}>{p}</span>;
    return <span key={i} className="cite" title={`source C${m[1]}`}>C{m[1]}</span>;
  });
}
