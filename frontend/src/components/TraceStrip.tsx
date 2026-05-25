import { useState } from "react";
import type { Trace } from "../lib/types";
import { STAGES } from "../lib/stageMeta";
import { PipelineTheater } from "./PipelineTheater";

// Compact post-flight summary — colored stage cells with timings.
// Clicking re-expands the full theater.
export function TraceStrip({ trace, startTs }: { trace: Trace; startTs: number }) {
  const [open, setOpen] = useState(false);

  if (open) {
    return (
      <div>
        <PipelineTheater trace={trace} startTs={startTs} />
        <button
          onClick={() => setOpen(false)}
          style={{
            marginTop: 8,
            fontFamily: "var(--mono)", fontSize: 9, letterSpacing: "0.18em",
            textTransform: "uppercase", color: "var(--muted-2)",
          }}
        >
          ↟ collapse trace
        </button>
      </div>
    );
  }

  const total = trace.totalLatencyMs ?? sumStages(trace);

  return (
    <div className="trace-strip" onClick={() => setOpen(true)} title="click to re-expand the audit theater">
      {STAGES.map(s => {
        const st = trace.stages[s.key];
        return (
          <div
            key={s.key}
            className="trace-cell"
            style={{ ["--stage-c" as any]: s.color }}
          >
            <span className="tc-k">{s.num} {s.label}</span>
            <span className="tc-v">
              {st.latencyMs != null ? `${st.latencyMs} ms` : "—"}
            </span>
          </div>
        );
      })}
      <div className="trace-cell trace-total">
        <span className="tc-k">Σ total</span>
        <span className="tc-v">
          {total > 1000 ? `${(total / 1000).toFixed(2)} s` : `${total | 0} ms`}
        </span>
      </div>
    </div>
  );
}

function sumStages(t: Trace) {
  return Object.values(t.stages).reduce((s, v) => s + (v.latencyMs ?? 0), 0);
}
