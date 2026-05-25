import { useEffect, useRef, useState } from "react";
import type { Trace } from "../../lib/types";

export function RerankStage({ trace }: { trace: Trace }) {
  const r = trace.rerank;
  const status = trace.stages.rerank.status;
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<string[]>([]);

  useEffect(() => {
    if (!r || !wrapRef.current || !svgRef.current) return;
    const wrap = wrapRef.current.getBoundingClientRect();
    const svg = svgRef.current;
    svg.setAttribute("viewBox", `0 0 ${wrap.width} ${wrap.height}`);

    const inLis = wrapRef.current.querySelectorAll<HTMLElement>(".rerank-row[data-i]");
    const outLis = wrapRef.current.querySelectorAll<HTMLElement>(".rerank-row[data-o]");
    const next: string[] = [];
    outLis.forEach(out => {
      const id = out.dataset.o!;
      const src = wrapRef.current!.querySelector<HTMLElement>(`.rerank-row[data-i="${id}"]`);
      if (!src) return;
      const a = src.getBoundingClientRect();
      const b = out.getBoundingClientRect();
      const w = wrap.width;
      const ay = a.top - wrap.top + a.height / 2;
      const by = b.top - wrap.top + b.height / 2;
      next.push(`M 0 ${ay} C ${w * 0.4} ${ay}, ${w * 0.6} ${by}, ${w} ${by}`);
    });
    setPaths(next);
  }, [r?.kept.join(","), r?.candidates.length]);

  return (
    <div className="stage-panel" style={{ ["--stage-c" as any]: "var(--c-rerank)" }}>
      <div className="sp-head">
        <div className="sp-num">05</div>
        <div>
          <h4 className="sp-title">Cross-Encoder Rerank</h4>
          <div className="sp-sub">{r?.in ?? 20} candidates · joint query/doc scoring · top 5 survive</div>
        </div>
        <div className="sp-lat">
          {status === "active" && !r?.latencyMs && "scoring pairs…"}
          {r?.latencyMs != null && `${r.latencyMs} ms`}
        </div>
      </div>

      <div className="rerank-stage" ref={wrapRef}>
        <div className="rerank-col">
          <h6>before · 20 candidates</h6>
          {r?.candidates.map((c, i) => (
            <div
              key={c.id}
              data-i={c.id}
              className={`rerank-row ${c.kept ? "kept" : (r.kept.length ? "killed" : "")}`}
              style={{ animationDelay: `${i * 22}ms` }}
            >
              <span className="r">{String(i + 1).padStart(2, "0")}</span>
              <span className="src">{c.src}</span>
              <span className="score">{c.pre.toFixed(3)}</span>
            </div>
          ))}
          {!r && status === "active" && (
            <div style={{ padding: 12, fontFamily: "var(--mono)", fontSize: 11, color: "var(--muted)" }}>
              awaiting candidates…
            </div>
          )}
        </div>
        <svg ref={svgRef} className="rerank-svg" preserveAspectRatio="none">
          {paths.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              stroke="var(--c-rerank)"
              strokeWidth="1"
              opacity="0.85"
              strokeDasharray="800"
              strokeDashoffset="800"
              style={{
                animation: `rrFlow 0.8s var(--ease) ${i * 80}ms forwards`,
              }}
            />
          ))}
          <style>{`@keyframes rrFlow { to { stroke-dashoffset: 0; } }`}</style>
        </svg>
        <div className="rerank-col">
          <h6>after · top 5</h6>
          {r && [...r.candidates]
            .filter(c => c.kept)
            .sort((a, b) => (b.post ?? 0) - (a.post ?? 0))
            .map((c, i) => (
              <div
                key={c.id}
                data-o={c.id}
                className="rerank-row kept"
                style={{ animationDelay: `${i * 60}ms` }}
              >
                <span className="r">{String(i + 1).padStart(2, "0")}</span>
                <span className="src">{c.src}</span>
                <span className="score" style={{ color: "var(--c-rerank)" }}>{(c.post ?? 0).toFixed(3)}</span>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
