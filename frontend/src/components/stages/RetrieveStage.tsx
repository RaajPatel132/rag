import type { Trace, RetrievalHit } from "../../lib/types";

// Renders the parallel BM25 / Dense pair (stages 02 & 03 in the chip bar).
export function RetrieveStage({ trace }: { trace: Trace }) {
  const bm = trace.bm25;
  const vc = trace.vector;
  const bmStatus = trace.stages.bm25.status;
  const vcStatus = trace.stages.vector.status;
  return (
    <div className="stage-panel" style={{ ["--stage-c" as any]: "var(--c-vector)" }}>
      <div className="sp-head">
        <div className="sp-num">02·03</div>
        <div>
          <h4 className="sp-title">Hybrid Retrieve</h4>
          <div className="sp-sub">BM25 sparse · dense cosine — run in parallel</div>
        </div>
        <div className="sp-lat">
          {(bm?.latencyMs ?? 0)} ms <span style={{ color: "var(--muted-2)" }}>·</span> {(vc?.latencyMs ?? 0)} ms
        </div>
      </div>

      <div className="rt-grid">
        <div className="rt-col" data-c="bm25">
          <div className="rt-col-head">
            <span className="name">BM25 · keyword</span>
            <span className="meta">tsvector · {bm?.results.length ?? 0} hits</span>
          </div>
          <RankList rows={bm?.results} active={bmStatus === "active"} kind="bm25" />
        </div>
        <div className="rt-col" data-c="vec">
          <div className="rt-col-head">
            <span className="name">Dense · cosine</span>
            <span className="meta">3-small · 1536-d · {vc?.results.length ?? 0} hits</span>
          </div>
          <RankList rows={vc?.results} active={vcStatus === "active"} kind="vec" />
        </div>
      </div>
    </div>
  );
}

function RankList({ rows, active, kind }: { rows?: RetrievalHit[]; active: boolean; kind: "bm25" | "vec" }) {
  if (!rows && active) {
    return (
      <div style={{ padding: 18, fontFamily: "var(--mono)", fontSize: 11, color: "var(--muted)" }}>
        scanning corpus…
      </div>
    );
  }
  if (!rows) {
    return (
      <div style={{ padding: 18, fontFamily: "var(--mono)", fontSize: 11, color: "var(--muted-2)" }}>
        ⌛ pending
      </div>
    );
  }
  return (
    <div className="rt-list">
      {rows.slice(0, 8).map((r, i) => (
        <div key={i} className="rt-item" style={{ animationDelay: `${i * 30}ms` }}>
          <span className="r">{String(i + 1).padStart(2, "0")}</span>
          <span className="src" title={r.preview}>{r.src}</span>
          <span className="score">{kind === "bm25" ? r.score.toFixed(2) : r.score.toFixed(3)}</span>
        </div>
      ))}
    </div>
  );
}
