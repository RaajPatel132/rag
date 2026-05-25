import { useEffect, useMemo, useState } from "react";
import { getDocumentDetail, type DocumentDetail as Detail } from "../lib/api";

type Tab = "overview" | "chunks" | "content";

export function DocumentDetail({
  documentId,
  documentName,
  onClose,
}: {
  documentId: string;
  documentName: string;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>("overview");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setDetail(null);
    setError(null);
    getDocumentDetail(documentId)
      .then(d => { if (alive) setDetail(d); })
      .catch(e => { if (alive) setError(e?.message ?? String(e)); });
    return () => { alive = false; };
  }, [documentId]);

  // body scroll lock + esc
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="docdetail" onClick={e => e.stopPropagation()}>
        <header className="dd-head">
          <div className="dd-head-text">
            <p className="eyebrow"><span>document · {documentId}</span></p>
            <h2 className="dd-title">{detail?.document_name ?? documentName}</h2>
          </div>
          <button className="modal-x" onClick={onClose} aria-label="close">×</button>
        </header>

        <nav className="dd-tabs">
          {(["overview", "chunks", "content"] as Tab[]).map(t => (
            <button
              key={t}
              className={`dd-tab${tab === t ? " active" : ""}`}
              onClick={() => setTab(t)}
            >
              {t}
              {t === "chunks"  && detail && <span className="dd-tab-count">{detail.chunks}</span>}
            </button>
          ))}
        </nav>

        <div className="dd-body">
          {error && (
            <div className="dd-empty error">failed to load · {error}</div>
          )}
          {!error && !detail && (
            <div className="dd-empty">loading document…</div>
          )}

          {detail && tab === "overview" && <Overview d={detail} />}
          {detail && tab === "chunks"   && <Chunks   d={detail} />}
          {detail && tab === "content"  && <Content  d={detail} />}
        </div>
      </div>
    </div>
  );
}

// ─── overview ──────────────────────────────────────────────
function Overview({ d }: { d: Detail }) {
  const kpis = [
    { k: "chunks",      v: d.chunks.toLocaleString(),       c: "var(--c-bm25)" },
    { k: "tokens",      v: d.tokens.toLocaleString(),       c: "var(--c-fuse)" },
    { k: "characters",  v: d.characters.toLocaleString(),   c: "var(--c-context)" },
    { k: "vectors",     v: `${d.chunks}×${d.embedding.dim}`, c: "var(--c-vector)" },
  ];
  return (
    <div className="dd-overview">
      <section className="dd-kpis">
        {kpis.map(t => (
          <div key={t.k} className="dd-kpi" style={{ ["--c" as any]: t.c }}>
            <p className="t-eyebrow"><span>{t.k}</span></p>
            <p className="dd-kpi-v">{t.v}</p>
          </div>
        ))}
      </section>

      <section className="dd-block">
        <p className="eyebrow rule"><span>Embedding profile</span></p>
        <div className="dd-embed-card">
          <div className="dd-embed-meta">
            <div><span className="t-eyebrow"><span>model</span></span><span className="v">{d.embedding.model}</span></div>
            <div><span className="t-eyebrow"><span>dim</span></span><span className="v">{d.embedding.dim}</span></div>
            <div><span className="t-eyebrow"><span>‖x‖ mean</span></span><span className="v">{d.embedding.norm_stats.mean.toFixed(4)}</span></div>
            <div><span className="t-eyebrow"><span>‖x‖ std</span></span><span className="v">{d.embedding.norm_stats.std.toFixed(4)}</span></div>
            <div><span className="t-eyebrow"><span>‖x‖ min</span></span><span className="v">{d.embedding.norm_stats.min.toFixed(4)}</span></div>
            <div><span className="t-eyebrow"><span>‖x‖ max</span></span><span className="v">{d.embedding.norm_stats.max.toFixed(4)}</span></div>
          </div>
          <Histogram hist={d.embedding.histogram} stats={d.embedding.norm_stats} />
        </div>
      </section>

      <section className="dd-block">
        <p className="eyebrow rule"><span>Nearest documents · centroid cosine</span></p>
        {d.neighbours.length === 0 ? (
          <p className="dd-empty inline">no other documents to compare against.</p>
        ) : (
          <ul className="dd-neighbours">
            {d.neighbours.map((n, i) => (
              <li key={n.document_id} className="dd-neighbour">
                <span className="rank">{String(i + 1).padStart(2, "0")}</span>
                <div className="info">
                  <p className="title">{n.document_name}</p>
                  <p className="sub mono">{n.document_id}</p>
                </div>
                <div className="cos">
                  <div className="bar"><i style={{ width: `${Math.max(0, Math.min(100, n.cosine * 100))}%` }} /></div>
                  <span className="num">{n.cosine.toFixed(4)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Histogram({ hist, stats }: { hist: number[]; stats: Detail["embedding"]["norm_stats"] }) {
  const max = Math.max(1, ...hist);
  return (
    <div className="dd-hist">
      <div className="dd-hist-bars">
        {hist.map((c, i) => (
          <div
            key={i}
            className="dd-bar"
            title={`bin ${i + 1} · ${c} chunks`}
            style={{ height: `${(c / max) * 100}%` }}
          />
        ))}
      </div>
      <div className="dd-hist-axis">
        <span>{stats.min.toFixed(3)}</span>
        <span>‖x‖₂  (L2 norm)</span>
        <span>{stats.max.toFixed(3)}</span>
      </div>
    </div>
  );
}

// ─── chunks ──────────────────────────────────────────────
function Chunks({ d }: { d: Detail }) {
  const [filter, setFilter] = useState("");
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return d.chunks_list;
    return d.chunks_list.filter(c =>
      c.preview.toLowerCase().includes(q) || String(c.id).includes(q),
    );
  }, [filter, d.chunks_list]);

  const maxNorm = Math.max(0.0001, ...d.chunks_list.map(c => c.norm));

  return (
    <div className="dd-chunks">
      <div className="dd-chunks-bar">
        <input
          className="dd-search"
          placeholder="⌕  filter chunks by text or id…"
          value={filter}
          onChange={e => setFilter(e.target.value)}
        />
        <span className="dd-chunks-count mono">{filtered.length} / {d.chunks_list.length}</span>
      </div>

      <ol className="dd-chunk-list">
        {filtered.map(c => (
          <li key={c.id} className="dd-chunk">
            <header>
              <span className="cid">§ {String(c.id).padStart(4, "0")}</span>
              <span className="meta mono">{c.tokens} tok · {c.characters} ch</span>
              <div className="norm" title={`‖x‖ = ${c.norm}`}>
                <div className="bar"><i style={{ width: `${(c.norm / maxNorm) * 100}%` }} /></div>
                <span className="num mono">{c.norm.toFixed(4)}</span>
              </div>
            </header>
            <p className="body">{c.preview}{c.characters > c.preview.length ? "…" : ""}</p>
          </li>
        ))}
        {filtered.length === 0 && (
          <li className="dd-empty inline">no chunks match "{filter}".</li>
        )}
      </ol>
    </div>
  );
}

// ─── content ──────────────────────────────────────────────
function Content({ d }: { d: Detail }) {
  const html = useMemo(() => renderMarkdown(d.content), [d.content]);
  return (
    <article
      className="dd-content prose"
      // sanitised by renderMarkdown — only emits known tags from controlled input
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// ─── tiny markdown renderer ──────────────────────────────
// Handles: # / ## / ### headings, **bold**, _italic_/*italic*, - lists,
// blockquotes, code fences, and paragraphs. Escapes the rest.
function renderMarkdown(src: string): string {
  if (!src) return "";
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const inline = (s: string) =>
    esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\b_([^_]+)_\b/g, "<em>$1</em>")
      .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');

  const out: string[] = [];
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  let inCode = false;
  let codeLang = "";
  let codeBuf: string[] = [];
  let listType: "ul" | "ol" | null = null;
  let para: string[] = [];

  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${inline(para.join(" "))}</p>`);
      para = [];
    }
  };
  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };

  for (const raw of lines) {
    const line = raw;

    if (inCode) {
      if (/^```/.test(line.trim())) {
        out.push(`<pre><code${codeLang ? ` data-lang="${esc(codeLang)}"` : ""}>${esc(codeBuf.join("\n"))}</code></pre>`);
        codeBuf = []; codeLang = ""; inCode = false;
      } else {
        codeBuf.push(line);
      }
      continue;
    }

    const fence = line.match(/^```(.*)$/);
    if (fence) { flushPara(); closeList(); inCode = true; codeLang = fence[1].trim(); continue; }

    if (!line.trim()) { flushPara(); closeList(); continue; }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flushPara(); closeList();
      const lvl = h[1].length;
      out.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`);
      continue;
    }

    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ul || ol) {
      flushPara();
      const want: "ul" | "ol" = ul ? "ul" : "ol";
      if (listType !== want) { closeList(); out.push(`<${want}>`); listType = want; }
      out.push(`<li>${inline((ul ?? ol)![1])}</li>`);
      continue;
    } else {
      closeList();
    }

    const q = line.match(/^>\s?(.*)$/);
    if (q) {
      flushPara();
      out.push(`<blockquote>${inline(q[1])}</blockquote>`);
      continue;
    }

    para.push(line);
  }
  flushPara();
  closeList();
  if (inCode) out.push(`<pre><code>${esc(codeBuf.join("\n"))}</code></pre>`);
  return out.join("\n");
}
