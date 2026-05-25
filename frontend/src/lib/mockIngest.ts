// Mock SSE generator for the Arxiv ingestion stream.
// Mirrors the event taxonomy the backend will emit (see api.py).

export type IngestStage =
  | "download" | "parse" | "chunk" | "embed" | "index";

export type IngestEvent =
  | { event: "ingest.start";    data: { paper_id: string; title: string; ts: number } }
  | { event: "download.done";   data: { bytes: number; pages: number; latency_ms: number } }
  | { event: "parse.done";      data: { pages: number; tokens: number; latency_ms: number } }
  | { event: "chunk.done";      data: { chunks: number; chunk_size: number; overlap: number; latency_ms: number } }
  | { event: "embed.progress";  data: { processed: number; total: number } }
  | { event: "embed.done";      data: { latency_ms: number } }
  | { event: "index.done";      data: { latency_ms: number } }
  | { event: "complete";        data: { doc_id: string; total_latency_ms: number } }
  | { event: "error";           data: { stage: IngestStage; message: string } };

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const jitter = (base: number, frac = 0.3) =>
  Math.round(base * (1 + (Math.random() - 0.5) * frac));

export async function* mockIngestArxiv(
  arxivId: string,
  title: string,
): AsyncGenerator<IngestEvent> {
  yield { event: "ingest.start", data: { paper_id: arxivId, title, ts: Date.now() } };

  await sleep(jitter(700));
  const pages = 8 + Math.floor(Math.random() * 24);
  const bytes = pages * (60_000 + Math.floor(Math.random() * 30_000));
  yield { event: "download.done", data: { bytes, pages, latency_ms: jitter(700) } };

  await sleep(jitter(450));
  const tokens = pages * (350 + Math.floor(Math.random() * 250));
  yield { event: "parse.done", data: { pages, tokens, latency_ms: jitter(450) } };

  await sleep(jitter(220));
  const chunkSize = 384;
  const overlap  = 64;
  const chunks = Math.max(8, Math.ceil(tokens / (chunkSize - overlap)));
  yield { event: "chunk.done", data: { chunks, chunk_size: chunkSize, overlap, latency_ms: jitter(220) } };

  // embed in 4-6 batches
  const batches = 4 + Math.floor(Math.random() * 3);
  for (let i = 1; i <= batches; i++) {
    await sleep(jitter(220, 0.5));
    yield {
      event: "embed.progress",
      data: { processed: Math.round((chunks * i) / batches), total: chunks },
    };
  }
  yield { event: "embed.done", data: { latency_ms: jitter(900) } };

  await sleep(jitter(120));
  yield { event: "index.done", data: { latency_ms: jitter(120) } };

  yield {
    event: "complete",
    data: { doc_id: arxivId, total_latency_ms: jitter(2400) },
  };
}
