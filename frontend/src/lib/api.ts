// ─────────────────────────────────────────────────────────
//  api.ts — thin fetch wrappers around the FastAPI backend.
//
//  All routes are *relative*; Vite proxies them to :8000 in dev
//  (see vite.config.ts). For production, build behind the same
//  origin as the API, or set up a reverse proxy.
//
//  These are the legacy endpoints that already work in api.py:
//    GET    /health
//    POST   /ingest          (multipart)
//    GET    /documents
//    DELETE /documents/:id
//    GET    /chats
//    GET    /chats/:id
//    PATCH  /chats/:id       { title }
//    DELETE /chats/:id
//    POST   /chat            { chat_id?, message }   — non-streaming
// ─────────────────────────────────────────────────────────

import type { Document } from "./types";

async function jsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail: string;
    try {
      const body = await res.json();
      detail = body.detail ?? body.message ?? res.statusText;
    } catch {
      detail = res.statusText;
    }
    throw new Error(`${res.status} ${detail}`);
  }
  return res.json();
}

// ── Health ──
export async function ping(): Promise<{ status: boolean; database: boolean }> {
  return jsonOrThrow(await fetch("/health"));
}

// ── Config (server-reported, env-derived) ──
export type ServerConfig = {
  llm:       { provider: string; model: string; backup_model: string };
  embedding: { provider: string; model: string; dim: number };
  rerank:    { provider: string; model: string };
};

export async function getConfig(): Promise<ServerConfig> {
  const r = await jsonOrThrow<{ status: boolean; config: ServerConfig }>(
    await fetch("/v1/config"),
  );
  return r.config;
}

// ── Documents ──
export type DocumentsResponse = { status: boolean; documents: Document[] };

export async function listDocuments(): Promise<Document[]> {
  const r = await jsonOrThrow<DocumentsResponse>(await fetch("/documents"));
  return r.documents ?? [];
}

export async function deleteDocument(id: string): Promise<void> {
  await jsonOrThrow(await fetch(`/documents/${encodeURIComponent(id)}`, { method: "DELETE" }));
}

export type DocumentDetail = {
  document_id:   string;
  document_name: string;
  characters:    number;
  tokens:        number;
  chunks:        number;
  embedding: {
    model:      string;
    dim:        number;
    norm_stats: { mean: number; std: number; min: number; max: number };
    histogram:  number[];
  };
  neighbours: { document_id: string; document_name: string; cosine: number }[];
  chunks_list: {
    id:         number;
    page:       number | null;
    preview:    string;
    tokens:     number;
    characters: number;
    norm:       number;
  }[];
  content: string;
};

export async function getDocumentDetail(id: string): Promise<DocumentDetail> {
  const r = await jsonOrThrow<{ status: boolean; document: DocumentDetail }>(
    await fetch(`/v1/documents/${encodeURIComponent(id)}`),
  );
  return r.document;
}

export async function ingestDocument(file: File): Promise<{ message: string }> {
  const fd = new FormData();
  fd.append("file", file);
  return jsonOrThrow(await fetch("/ingest", { method: "POST", body: fd }));
}

// ── Chats ──
export type ServerMessage = {
  id?: number;
  role: "user" | "assistant";
  content: string;
  token_count?: number | null;
  extra_info?: { type?: string } | null;
};

export type ServerChat = {
  id: number;
  title: string;
  created_at: string;
  messages?: ServerMessage[];
  summary?: string | null;
  summary_until_message_id?: number | null;
};

export async function listChats(): Promise<ServerChat[]> {
  const r = await jsonOrThrow<{ status: boolean; chats: ServerChat[] }>(await fetch("/chats"));
  return r.chats ?? [];
}

export async function getChat(id: number | string): Promise<ServerChat> {
  const r = await jsonOrThrow<{ status: boolean; chat: ServerChat }>(
    await fetch(`/chats/${encodeURIComponent(String(id))}`),
  );
  return r.chat;
}

export async function renameChat(id: number | string, title: string): Promise<void> {
  await jsonOrThrow(
    await fetch(`/chats/${encodeURIComponent(String(id))}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }),
  );
}

export async function deleteChat(id: number | string): Promise<void> {
  await jsonOrThrow(
    await fetch(`/chats/${encodeURIComponent(String(id))}`, { method: "DELETE" }),
  );
}

// ── Chat turn (non-streaming legacy) ──
// Used as a fallback when the SSE /v1/chat is unavailable.
export async function sendChatLegacy(
  message: string,
  chatId?: number | string | null,
): Promise<{ chat_id: number; response: string }> {
  const r = await jsonOrThrow<{ status: boolean; chat_id: number; response: string }>(
    await fetch("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId == null ? null : Number(chatId),
        message,
      }),
    }),
  );
  return { chat_id: r.chat_id, response: r.response };
}

// ─────────────────────────────────────────────────────────
// SSE — generic stream reader.
//
// Uses fetch+ReadableStream so we can POST a JSON body (EventSource doesn't
// support POST). Yields typed { event, data } objects.
// ─────────────────────────────────────────────────────────

export type SSEFrame = { event: string; data: any };

export async function* streamSSE(
  url: string,
  body: any,
  signal?: AbortSignal,
): AsyncGenerator<SSEFrame> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept":       "text/event-stream",
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    // Surface a structured error in the same shape as a server "error" frame
    let detail = res.statusText;
    try { detail = (await res.json()).detail ?? detail; } catch {}
    yield { event: "error", data: { stage: "transport", message: `${res.status} ${detail}` } };
    return;
  }
  const reader = res.body
    .pipeThrough(new TextDecoderStream())
    .getReader();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    // Frames are separated by a blank line.
    const frames = buf.split(/\r?\n\r?\n/);
    buf = frames.pop() ?? "";
    for (const raw of frames) {
      if (!raw.trim()) continue;
      let event = "message";
      let dataLines: string[] = [];
      for (const line of raw.split(/\r?\n/)) {
        if (line.startsWith(":"))         continue;            // comment / heartbeat
        else if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:"))  dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length === 0) continue;
      const dataStr = dataLines.join("\n");
      let data: any;
      try { data = JSON.parse(dataStr); }
      catch { data = dataStr; }
      yield { event, data };
    }
  }
}

// ── Chat turn (SSE) ──
export type TurnRequest = { chat_id: number | null; message: string };

export function streamChatTurn(req: TurnRequest, signal?: AbortSignal) {
  return streamSSE("/v1/chat", req, signal);
}
