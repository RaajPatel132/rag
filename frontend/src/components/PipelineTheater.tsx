import { useEffect, useState } from "react";
import type { StageKey, Trace } from "../lib/types";
import { STAGES } from "../lib/stageMeta";
import { TransformStage } from "./stages/TransformStage";
import { RetrieveStage } from "./stages/RetrieveStage";
import { FuseStage } from "./stages/FuseStage";
import { RerankStage } from "./stages/RerankStage";
import { ContextStage } from "./stages/ContextStage";
import { GenerateStage } from "./stages/GenerateStage";

// Live theater rendered inside the in-flight assistant message.
// When streaming completes, the parent renders a compact TraceStrip instead.
export function PipelineTheater({ trace, startTs }: { trace: Trace; startTs: number }) {
  // The expanded stage is derived per-render from the latest trace, so the
  // bottom panel can never lag behind the stage-chip bar. A click on a chip
  // pins it (`pinned`) until trace settles — at which point auto-follow resumes.
  const [pinned, setPinned] = useState<StageKey | null>(null);
  const auto = activeKey(trace);
  const expanded: StageKey = pinned ?? auto;
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (trace.totalLatencyMs != null) return; // settled
    const id = setInterval(() => setNow(Date.now()), 50);
    return () => clearInterval(id);
  }, [trace.totalLatencyMs]);

  // Drop the pin once the turn is fully settled so the post-flight view
  // reflects whatever stage the user last looked at — but not before.
  useEffect(() => {
    if (trace.totalLatencyMs != null) setPinned(null);
  }, [trace.totalLatencyMs]);

  const elapsed = trace.totalLatencyMs ?? Math.max(0, now - startTs);
  const elapsedLabel = elapsed > 1000 ? `${(elapsed / 1000).toFixed(2)} s` : `${elapsed | 0} ms`;

  return (
    <div className="theater">
      <header className="theater-top">
        <div className="theater-title">
          ⌖ Pipeline — {trace.totalLatencyMs != null ? "complete" : "in flight"}
        </div>
        <div className="theater-elapsed">
          elapsed <strong>{elapsedLabel}</strong>
        </div>
      </header>

      <div className="stage-bar">
        {STAGES.map(s => {
          const st = trace.stages[s.key];
          const isActive = st.status === "active";
          const isDone = st.status === "done";
          const cls =
            "stage-chip" +
            (isActive ? " active" : "") +
            (isDone ? " done" : "") +
            (st.status === "pending" ? " pending" : "");
          return (
            <div
              key={s.key}
              className={cls}
              style={{ ["--stage-c" as any]: s.color }}
              onClick={() => setExpanded(s.key)}
            >
              <div className="sc-num">{s.num}</div>
              <div className="sc-name">{s.label}</div>
              <div className="sc-meta">
                {isActive && "running…"}
                {isDone && st.latencyMs != null && `${st.latencyMs} ms`}
                {st.status === "pending" && "—"}
              </div>
            </div>
          );
        })}
      </div>

      {/* per-stage panel */}
      {expanded === "transform" && <TransformStage trace={trace} />}
      {(expanded === "bm25" || expanded === "vector") && <RetrieveStage trace={trace} />}
      {expanded === "fuse" && <FuseStage trace={trace} />}
      {expanded === "rerank" && <RerankStage trace={trace} />}
      {expanded === "context" && <ContextStage trace={trace} />}
      {expanded === "generate" && <GenerateStage trace={trace} />}

      {trace.error && (
        <div className="theater-error">
          ! error in <strong>{trace.error.stage}</strong> — {trace.error.message}
        </div>
      )}
    </div>
  );
}

function activeKey(trace: Trace): StageKey {
  // priority order — active stage wins, else last done, else first
  const order: StageKey[] = ["transform", "bm25", "vector", "fuse", "rerank", "context", "generate"];
  const active = order.find(k => trace.stages[k].status === "active");
  if (active) return active;
  const lastDone = [...order].reverse().find(k => trace.stages[k].status === "done");
  return lastDone ?? "transform";
}
