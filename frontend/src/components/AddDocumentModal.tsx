import { useCallback, useEffect, useMemo, useState } from "react";
import { ARXIV_CATALOG, type ArxivPaper } from "../lib/arxivCatalog";
import { type IngestStage } from "../lib/mockIngest";
import { streamSSE } from "../lib/api";
import { useStore } from "../state/store";

// Flip to true to drive the modal from the in-process mock (no backend).
const USE_MOCK_INGEST = false;

type QueueItem = {
  uid: string;                       // unique key (paper id can repeat across reruns)
  paper: ArxivPaper;
  stage: IngestStage | "complete" | "error";
  progress: { processed: number; total: number };
  pages?: number;
  tokens?: number;
  chunks?: number;
  totalLatencyMs?: number;
  error?: string;
};

const STAGES: IngestStage[] = ["download", "parse", "chunk", "embed", "index"];
const STAGE_LABEL: Record<IngestStage, string> = {
  download: "downloading", parse: "parsing", chunk: "chunking",
  embed: "embedding", index: "indexing",
};
const STAGE_COLOR: Record<IngestStage, string> = {
  download: "var(--c-embed)",
  parse:    "var(--c-transform)",
  chunk:    "var(--c-bm25)",
  embed:    "var(--c-vector)",
  index:    "var(--c-fuse)",
};

const SLOTS = 5;

export function AddDocumentModal({ onClose }: { onClose: () => void }) {
  const refreshDocuments = useStore(s => s.refreshDocuments);

  // ── slot state — initial 5 + pool to replace consumed cards ──
  const [displayed, setDisplayed] = useState<ArxivPaper[]>(() => ARXIV_CATALOG.slice(0, SLOTS));
  const [pool, setPool] = useState<ArxivPaper[]>(() => ARXIV_CATALOG.slice(SLOTS));

  // ids currently animating out of the grid
  const [leaving, setLeaving] = useState<Set<string>>(new Set());

  const [queue, setQueue] = useState<QueueItem[]>([]);

  // close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // body scroll lock
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  const updateQueueItem = useCallback((uid: string, patch: Partial<QueueItem>) => {
    setQueue(q => q.map(i => (i.uid === uid ? { ...i, ...patch } : i)));
  }, []);

  const startIngest = useCallback(async (uid: string, paper: ArxivPaper) => {
    const stream = USE_MOCK_INGEST
      ? (await import("../lib/mockIngest")).mockIngestArxiv(paper.id, paper.title)
      : streamSSE("/v1/ingest/arxiv", { arxiv_id: paper.id, title: paper.title });

    try {
      for await (const ev of stream) {
        switch (ev.event) {
          case "ingest.start":
            updateQueueItem(uid, { stage: "download" });
            break;
          case "download.done":
            updateQueueItem(uid, { stage: "parse", pages: ev.data.pages });
            break;
          case "parse.done":
            updateQueueItem(uid, { stage: "chunk", tokens: ev.data.tokens, pages: ev.data.pages });
            break;
          case "chunk.done":
            updateQueueItem(uid, {
              stage: "embed",
              chunks: ev.data.chunks,
              progress: { processed: 0, total: ev.data.chunks },
            });
            break;
          case "embed.progress":
            updateQueueItem(uid, {
              progress: { processed: ev.data.processed, total: ev.data.total },
            });
            break;
          case "embed.done":
            updateQueueItem(uid, { stage: "index" });
            break;
          case "index.done":
            updateQueueItem(uid, { stage: "index" });
            break;
          case "complete":
            updateQueueItem(uid, { stage: "complete", totalLatencyMs: ev.data.total_latency_ms });
            // Await so the new row is in the store before the user closes the modal.
            await refreshDocuments();
            break;
          case "error":
            updateQueueItem(uid, { stage: "error", error: ev.data.message });
            break;
        }
      }
    } catch (e: any) {
      updateQueueItem(uid, { stage: "error", error: e.message ?? String(e) });
    }
  }, [refreshDocuments, updateQueueItem]);

  const onAdd = useCallback((paper: ArxivPaper) => {
    // 1. start the leave animation in the grid
    setLeaving(prev => new Set(prev).add(paper.id));

    // 2. enqueue an item with initial state (the animation feels like the
    //    card "lands" in the queue as it appears)
    const uid = `q-${paper.id}-${Date.now()}`;
    setQueue(q => [{
      uid, paper, stage: "download",
      progress: { processed: 0, total: 0 },
    }, ...q]);

    // 3. kick off the ingest stream
    startIngest(uid, paper);

    // 4. after the leave anim settles, swap in a replacement from the pool
    window.setTimeout(() => {
      setDisplayed(prev => {
        const idx = prev.findIndex(p => p.id === paper.id);
        if (idx === -1) return prev;
        const next = [...prev];
        let replacement: ArxivPaper | undefined;
        setPool(curr => {
          if (curr.length === 0) return curr;
          replacement = curr[0];
          return curr.slice(1);
        });
        if (replacement) next[idx] = replacement;
        else next.splice(idx, 1);
        return next;
      });
      setLeaving(prev => {
        const n = new Set(prev);
        n.delete(paper.id);
        return n;
      });
    }, 540);
  }, [startIngest]);

  const completedCount = useMemo(
    () => queue.filter(q => q.stage === "complete").length,
    [queue],
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <header className="modal-head">
          <div>
            <p className="eyebrow"><span>arxiv · ingest</span></p>
            <h2 className="modal-title">Pick a paper. <em>Watch it become memory.</em></h2>
          </div>
          <button className="modal-x" onClick={onClose} aria-label="close">×</button>
        </header>

        <section className="modal-section">
          <div className="modal-sec-head">
            <p className="eyebrow"><span>five picks · ai &amp; ml</span></p>
            <span className="modal-meta">{pool.length} more in queue</span>
          </div>

          <div className="papergrid">
            {displayed.map(p => (
              <article
                key={p.id}
                className={`papercard${leaving.has(p.id) ? " leaving" : " entering"}`}
              >
                <div className="pc-head">
                  <span className="pc-id">{p.id}</span>
                  <span className="pc-cat">{p.category}</span>
                </div>
                <h3 className="pc-title">{p.title}</h3>
                <p className="pc-meta">{p.authors} · {p.year}</p>
                <p className="pc-abs">{p.abstract}</p>
                <button
                  className="pc-add"
                  onClick={() => onAdd(p)}
                  disabled={leaving.has(p.id)}
                >
                  ＋ ingest
                </button>
              </article>
            ))}
            {displayed.length === 0 && (
              <div className="papergrid-empty">
                catalog exhausted — close and reopen to refresh.
              </div>
            )}
          </div>
        </section>

        <section className="modal-section queue-section">
          <div className="modal-sec-head">
            <p className="eyebrow"><span>ingestion queue</span></p>
            <span className="modal-meta">
              {queue.length === 0 ? "—" : `${completedCount} / ${queue.length} complete`}
            </span>
          </div>

          {queue.length === 0 ? (
            <div className="queue-empty">
              click ＋ ingest on a card above — it will land here.
            </div>
          ) : (
            <ul className="queue">
              {queue.map(item => <QueueRow key={item.uid} item={item} />)}
            </ul>
          )}
        </section>

        <footer className="modal-foot">
          <span className="modal-foot-hint">esc to close</span>
          <button className="btn-ghost" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}

function QueueRow({ item }: { item: QueueItem }) {
  const isDone = item.stage === "complete";
  const isErr  = item.stage === "error";
  const pct = useMemo(() => {
    if (isErr) return 0;
    if (isDone) return 100;
    const stageIdx = STAGES.indexOf(item.stage as IngestStage);
    const base = stageIdx < 0 ? 0 : (stageIdx / STAGES.length) * 100;
    const within = item.progress.total > 0
      ? (item.progress.processed / item.progress.total) * (100 / STAGES.length)
      : 0;
    return Math.min(100, base + within);
  }, [item, isDone, isErr]);

  const activeColor =
    isErr ? "var(--c-rerank)"
    : isDone ? "var(--c-bm25)"
    : (item.stage as IngestStage) in STAGE_COLOR ? STAGE_COLOR[item.stage as IngestStage]
    : "var(--c-vector)";

  return (
    <li className="qrow" style={{ ["--row-c" as any]: activeColor }}>
      <div className="qrow-top">
        <div className="qrow-title">
          <span className="qrow-id">{item.paper.id}</span>
          <span className="qrow-name" title={item.paper.title}>{item.paper.title}</span>
        </div>
        <div className="qrow-state">
          {isErr ? <span className="q-err">error · {item.error}</span>
          : isDone ? <span className="q-done">✓ indexed · {item.totalLatencyMs} ms</span>
          : <span className="q-active">{STAGE_LABEL[item.stage as IngestStage] ?? "queued"}…</span>}
        </div>
      </div>

      <div className="qrow-stages">
        {STAGES.map((s, i) => {
          const idx = STAGES.indexOf(item.stage as IngestStage);
          const done = isDone || (idx >= 0 && i < idx);
          const active = !isDone && !isErr && i === idx;
          return (
            <div
              key={s}
              className={`qstage${done ? " done" : ""}${active ? " active" : ""}`}
              style={{ ["--s-c" as any]: STAGE_COLOR[s] }}
              title={STAGE_LABEL[s]}
            >
              <span className="qs-dot" />
              <span className="qs-name">{STAGE_LABEL[s]}</span>
            </div>
          );
        })}
      </div>

      <div className="qrow-meta">
        {item.pages != null   && <span>{item.pages} pages</span>}
        {item.tokens != null  && <span>{item.tokens.toLocaleString()} tok</span>}
        {item.chunks != null  && <span>{item.chunks} chunks</span>}
        {item.progress.total > 0 && !isDone && !isErr && (
          <span>{item.progress.processed} / {item.progress.total} embedded</span>
        )}
      </div>

      <div className="qrow-bar">
        <i style={{ width: `${pct}%`, background: activeColor }} />
      </div>
    </li>
  );
}
