import type { ReactNode } from "react";
import type { Trace } from "../../lib/types";
import { useStore } from "../../state/store";

export function GenerateStage({ trace }: { trace: Trace }) {
  const g = trace.generate;
  const status = trace.stages.generate.status;
  const liveModel = useStore(s => s.config?.llm.model);
  const model = g?.model ?? liveModel ?? "model";
  return (
    <div className="stage-panel" style={{ ["--stage-c" as any]: "var(--c-generate)" }}>
      <div className="sp-head">
        <div className="sp-num">07</div>
        <div>
          <h4 className="sp-title">Generation &amp; Citation</h4>
          <div className="sp-sub">{model} · streaming · grounded</div>
        </div>
        <div className="sp-lat">
          {g?.latencyMs != null && `${g.latencyMs.toLocaleString()} ms`}
        </div>
      </div>

      <div className="gen-wrap">
        <div className="gen-stream">
          {g ? renderWithCitations(g.text) : null}
          {status === "active" && <span className="gen-caret" />}
        </div>

        <div className="gen-stats">
          <div className="gen-stat">
            <div className="k">tok in</div>
            <div className="v">{g?.tokensIn?.toLocaleString() ?? "—"}</div>
          </div>
          <div className="gen-stat">
            <div className="k">tok out</div>
            <div className="v">{g?.tokensOut?.toLocaleString() ?? "—"}</div>
          </div>
          <div className="gen-stat">
            <div className="k">cost</div>
            <div className="v">${g?.costUsd?.toFixed(4) ?? "—"}</div>
          </div>
          <div className="gen-stat">
            <div className="k">faithfulness</div>
            <div className="v">{g?.metrics?.faithfulness ?? "—"}</div>
          </div>
          <div className="gen-stat">
            <div className="k">MRR</div>
            <div className="v">{g?.metrics?.mrr ?? "—"}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

// Replaces [Cn] markers with colored pill citations.
function renderWithCitations(text: string): ReactNode {
  const parts = text.split(/(\[C\d+\])/g);
  return parts.map((p, i) => {
    const m = p.match(/^\[C(\d+)\]$/);
    if (!m) return <span key={i}>{p}</span>;
    const n = +m[1];
    return (
      <span key={i} className="cite" data-c={String(((n - 1) % 5) + 1)}>
        C{n}
      </span>
    );
  });
}
