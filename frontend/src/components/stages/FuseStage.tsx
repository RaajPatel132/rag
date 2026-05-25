import type { Trace } from "../../lib/types";

export function FuseStage({ trace }: { trace: Trace }) {
  const f = trace.fuse;
  const status = trace.stages.fuse.status;
  return (
    <div className="stage-panel" style={{ ["--stage-c" as any]: "var(--c-fuse)" }}>
      <div className="sp-head">
        <div className="sp-num">04</div>
        <div>
          <h4 className="sp-title">Reciprocal Rank Fusion</h4>
          <div className="sp-sub">rank-based merge · k = 60</div>
        </div>
        <div className="sp-lat">
          {status === "active" && "fusing…"}
          {f && `${f.latencyMs} ms · ${f.results.length} candidates`}
        </div>
      </div>

      <div className="fuse-wrap">
        <div className="fuse-list">
          {f?.results.map((r, i) => (
            <div key={i} className="fuse-item" style={{ animationDelay: `${i * 28}ms` }}>
              <span className="r">{String(i + 1).padStart(2, "0")}</span>
              <span className="src">{r.src}</span>
              <span className="badges">
                {r.bm25_rank != null && <span className="badge bm">B·{r.bm25_rank}</span>}
                {r.vec_rank != null && <span className="badge vc">V·{r.vec_rank}</span>}
              </span>
              <span className="rrf">{r.rrf.toFixed(4)}</span>
            </div>
          ))}
          {!f && status === "active" && (
            <div style={{ padding: 14, fontFamily: "var(--mono)", fontSize: 11, color: "var(--muted)" }}>
              merging rankings…
            </div>
          )}
        </div>
        <aside className="fuse-math">
          <h5>The Math</h5>
          <pre>{`RRF(d) = Σ  1 / (k + rᵢ(d))
         i

k = ${f?.k ?? 60}`}</pre>
          <p>
            Rank-based fusion — a document is rewarded for ranking <em>somewhere</em>
            in any retriever; absence contributes zero. Robust to score-distribution drift.
          </p>
        </aside>
      </div>
    </div>
  );
}
