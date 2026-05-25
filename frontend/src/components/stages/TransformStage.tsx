import type { Trace } from "../../lib/types";

export function TransformStage({ trace }: { trace: Trace }) {
  const tx = trace.transform;
  const status = trace.stages.transform.status;
  return (
    <div className="stage-panel" style={{ ["--stage-c" as any]: "var(--c-transform)" }}>
      <div className="sp-head">
        <div className="sp-num">01</div>
        <div>
          <h4 className="sp-title">Query Rewrite</h4>
          <div className="sp-sub">hyde · sub-query decomposition</div>
        </div>
        <div className="sp-lat">
          {status === "active" && "transforming…"}
          {trace.stages.transform.latencyMs != null && `${trace.stages.transform.latencyMs} ms`}
        </div>
      </div>

      {!tx && status === "active" && (
        <Shimmer lines={3} />
      )}

      {tx && (
        <div className="tx-grid">
          <div className="tx-card">
            <span className="tx-eye">original · raw user message</span>
            <p className="tx-text">{tx.original}</p>
          </div>
          <div className="tx-card">
            <span className="tx-eye">
              standalone · self-contained rewrite
              {tx.standalone && tx.standalone !== tx.original && (
                <span style={{ marginLeft: 8, color: "var(--c-transform)" }}>· rewritten</span>
              )}
            </span>
            {tx.standalone && tx.standalone !== tx.original ? (
              <p className="tx-text">{tx.standalone}</p>
            ) : (
              <p className="tx-text" style={{ opacity: 0.55 }}>
                <em>already self-contained — used as-is</em>
              </p>
            )}
          </div>
          <div className="tx-card" style={{ gridColumn: "1 / -1" }}>
            <span className="tx-eye">hyde · hypothetical expansion</span>
            <p className="tx-text hyde">{tx.hyde || <em>—</em>}</p>
          </div>
          <div className="tx-card" style={{ gridColumn: "1 / -1" }}>
            <span className="tx-eye">decomposed sub-queries</span>
            <ul className="tx-subs">
              {tx.subQueries.map((q, i) => <li key={i}>{q}</li>)}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

function Shimmer({ lines = 2 }: { lines?: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} style={{
          height: 12,
          background: "linear-gradient(90deg, var(--ink-3) 0%, var(--line-2) 50%, var(--ink-3) 100%)",
          backgroundSize: "200% 100%",
          animation: "shimmer 1.4s linear infinite",
        }} />
      ))}
      <style>{`
        @keyframes shimmer { 0% { background-position: 200% 0;} 100% { background-position: -200% 0;} }
      `}</style>
    </div>
  );
}
