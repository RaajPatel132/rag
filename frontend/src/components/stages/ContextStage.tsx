import type { Trace } from "../../lib/types";

export function ContextStage({ trace }: { trace: Trace }) {
  const c = trace.context;
  const status = trace.stages.context.status;
  return (
    <div className="stage-panel" style={{ ["--stage-c" as any]: "var(--c-context)" }}>
      <div className="sp-head">
        <div className="sp-num">06</div>
        <div>
          <h4 className="sp-title">Context Assembly</h4>
          <div className="sp-sub">survivors slotted into the prompt window</div>
        </div>
        <div className="sp-lat">
          {c ? `${c.totalTokens.toLocaleString()} tokens` : status === "active" ? "packing…" : ""}
        </div>
      </div>

      {c && (
        <>
          <div className="ctx-blocks">
            {c.blocks.map(b => (
              <div key={b.cid} className="ctx-block" data-c={String(b.origin)} style={{ animationDelay: `${b.cid * 50}ms` }}>
                <span className="ctx-cid">C{b.cid}</span>
                <div className="ctx-body">{b.body}</div>
                <span className="ctx-meta">{b.src} · {b.tokens} tok</span>
              </div>
            ))}
          </div>

          <div className="ctx-budget">
            {c.budget.map((b, i) => (
              <span
                key={i}
                data-label={`${b.k} · ${b.tokens} tok`}
                style={{
                  width: `${(b.tokens / c.totalTokens) * 100}%`,
                  background: b.color,
                }}
              />
            ))}
          </div>
          <div style={{
            display: "flex", justifyContent: "space-between", marginTop: 6,
            fontFamily: "var(--mono)", fontSize: 9, letterSpacing: "0.14em",
            textTransform: "uppercase", color: "var(--muted-2)",
          }}>
            {c.budget.map((b, i) => (
              <span key={i}>{b.k} · {b.tokens.toLocaleString()}</span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
