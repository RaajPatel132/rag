import { create } from "zustand";
import type { Chat, Document, Message, StageKey, Trace } from "../lib/types";
import { mockTurn, StreamEvent } from "../lib/mockStream";
import * as api from "../lib/api";

// Set to true to bypass /v1/chat and drive the theater from the in-process
// mock generator (useful when the backend / API keys aren't available).
const USE_MOCK_STREAM = false;

// ─────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────
const emptyTrace = (): Trace => ({
  stages: {
    transform: { status: "pending" },
    embed:     { status: "pending" },
    bm25:      { status: "pending" },
    vector:    { status: "pending" },
    fuse:      { status: "pending" },
    rerank:    { status: "pending" },
    context:   { status: "pending" },
    generate:  { status: "pending" },
  },
});

function autoTitle(t: string): string {
  const clean = t.replace(/\s+/g, " ").trim();
  return clean.length <= 56 ? clean : clean.slice(0, 56) + "…";
}

function serverToChat(s: api.ServerChat): Chat {
  // Pull a preview from the last user message if we have them.
  const lastUser = (s.messages ?? []).filter(m => m.role === "user").at(-1);
  const turns = (s.messages ?? []).filter(m => m.role === "user").length;
  const tokens = (s.messages ?? []).reduce((a, m) => a + (m.token_count ?? 0), 0);
  return {
    id: String(s.id),
    title: s.title || "untitled",
    createdAt: s.created_at ? new Date(s.created_at).getTime() : Date.now(),
    preview: lastUser?.content ?? "—",
    messages: (s.messages ?? [])
      // Hide RAG-context system messages from the visible thread.
      .filter(m => m.extra_info?.type !== "rag_context")
      .map((m, i) => ({
        id: `m-${s.id}-${m.id ?? i}`,
        role: m.role,
        content: m.content,
        ts: Date.now(),
      })),
    totals: { turns, tokens },
    hydrated: Array.isArray(s.messages),
  };
}

// ─────────────────────────────────────────────────────────
// Store
// ─────────────────────────────────────────────────────────
type RailTab = "threads" | "corpus";

type Store = {
  // chats
  chats: Chat[];
  activeChatId: string | null;
  isStreaming: boolean;
  chatsLoading: boolean;
  chatsError: string | null;

  // corpus
  documents: Document[];
  docsLoading: boolean;
  docsError: string | null;
  ingesting: boolean;

  // ui
  railTab: RailTab;

  // health
  health: { api: boolean; db: boolean };

  // server-reported runtime config (model identifiers etc.)
  config: api.ServerConfig | null;

  // actions
  setRailTab: (t: RailTab) => void;
  refreshChats: () => Promise<void>;
  refreshDocuments: () => Promise<void>;
  refreshHealth: () => Promise<void>;
  refreshConfig: () => Promise<void>;
  selectChat: (id: string) => Promise<void>;
  newChat: () => void;
  renameActive: (title: string) => Promise<void>;
  removeChat: (id: string) => Promise<void>;
  uploadDocument: (file: File) => Promise<void>;
  removeDocument: (id: string) => Promise<void>;
  sendMessage: (text: string) => Promise<void>;
  getActive: () => Chat | undefined;
};

export const useStore = create<Store>((set, get) => ({
  chats: [],
  activeChatId: null,
  isStreaming: false,
  chatsLoading: false,
  chatsError: null,

  documents: [],
  docsLoading: false,
  docsError: null,
  ingesting: false,

  railTab: "threads",

  health: { api: false, db: false },

  config: null,

  setRailTab: t => set({ railTab: t }),

  refreshConfig: async () => {
    try {
      const config = await api.getConfig();
      set({ config });
    } catch (e) {
      console.warn("config load failed", e);
    }
  },

  // ── chats ──
  refreshChats: async () => {
    set({ chatsLoading: true, chatsError: null });
    try {
      const rows = await api.listChats();
      const chats = rows
        .map(serverToChat)
        .sort((a, b) => b.createdAt - a.createdAt);
      set({ chats, chatsLoading: false });
    } catch (e: any) {
      set({ chatsError: e.message ?? String(e), chatsLoading: false });
    }
  },

  selectChat: async id => {
    set({ activeChatId: id });
    const chat = get().chats.find(c => c.id === id);
    if (!chat || chat.hydrated || /^c-(local|new)/.test(id)) return;
    try {
      const full = await api.getChat(id);
      const hydrated = serverToChat(full);
      set(st => ({
        chats: st.chats.map(c => (c.id === id ? { ...c, ...hydrated, hydrated: true } : c)),
      }));
    } catch (e) {
      // leave the stub; user can retry
      console.warn("getChat failed", e);
    }
  },

  newChat: () => {
    // Local-only until first message lands; backend assigns a real id then.
    const id = `c-new-${Math.random().toString(36).slice(2, 8)}`;
    set(st => ({
      chats: [
        {
          id, title: "New thread", createdAt: Date.now(),
          preview: "—", messages: [], totals: { turns: 0, tokens: 0 },
          hydrated: true,
        },
        ...st.chats,
      ],
      activeChatId: id,
    }));
  },

  renameActive: async title => {
    const id = get().activeChatId;
    if (!id) return;
    const prev = get().chats;
    // optimistic
    set(st => ({
      chats: st.chats.map(c => (c.id === id ? { ...c, title } : c)),
    }));
    if (/^c-(new|local)/.test(id)) return; // not on server yet
    try {
      await api.renameChat(id, title);
    } catch (e) {
      console.warn("rename failed, reverting", e);
      set({ chats: prev });
    }
  },

  removeChat: async id => {
    const prev = get().chats;
    set(st => ({
      chats: st.chats.filter(c => c.id !== id),
      activeChatId: st.activeChatId === id ? null : st.activeChatId,
    }));
    if (/^c-(new|local)/.test(id)) return;
    try {
      await api.deleteChat(id);
    } catch (e) {
      console.warn("delete failed, reverting", e);
      set({ chats: prev });
    }
  },

  // ── documents ──
  refreshDocuments: async () => {
    set({ docsLoading: true, docsError: null });
    try {
      const documents = await api.listDocuments();
      set({ documents, docsLoading: false });
    } catch (e: any) {
      set({ docsError: e.message ?? String(e), docsLoading: false });
    }
  },

  uploadDocument: async file => {
    set({ ingesting: true });
    try {
      await api.ingestDocument(file);
      await get().refreshDocuments();
    } catch (e: any) {
      set({ docsError: e.message ?? String(e) });
    } finally {
      set({ ingesting: false });
    }
  },

  removeDocument: async id => {
    const prev = get().documents;
    set(st => ({ documents: st.documents.filter(d => d.document_id !== id) }));
    try {
      await api.deleteDocument(id);
    } catch (e: any) {
      console.warn("delete document failed, reverting", e);
      set({ documents: prev, docsError: e.message ?? String(e) });
    }
  },

  refreshHealth: async () => {
    try {
      const h = await api.ping();
      set({ health: { api: !!h.status, db: !!h.database } });
    } catch {
      set({ health: { api: false, db: false } });
    }
  },

  getActive: () => {
    const { chats, activeChatId } = get();
    return chats.find(c => c.id === activeChatId);
  },

  // ── chat turn (SSE) ──
  sendMessage: async (text: string) => {
    let { activeChatId } = get();
    if (!activeChatId) {
      get().newChat();
      activeChatId = get().activeChatId!;
    }
    let chatId = activeChatId;
    const isLocal = /^c-(new|local)/.test(chatId);
    const serverChatId: number | null = isLocal ? null : Number(chatId);

    const userMsg: Message = {
      id: `m-${Date.now()}`, role: "user", content: text, ts: Date.now(),
    };
    const asstMsg: Message = {
      id: `m-${Date.now() + 1}`, role: "assistant", content: "",
      ts: Date.now(), trace: emptyTrace(),
    };

    set(st => ({
      isStreaming: true,
      chats: st.chats.map(c =>
        c.id !== chatId ? c : {
          ...c,
          title: c.messages.length === 0 ? autoTitle(text) : c.title,
          preview: text,
          messages: [...c.messages, userMsg, asstMsg],
        },
      ),
    }));

    // chat id may be re-keyed by turn.start.data.chat_id mid-stream — keep
    // a mutable handle so subsequent patches still target the right chat.
    let currentChatId = chatId;
    const patchChat = (mapper: (c: Chat) => Chat) =>
      set(st => ({ chats: st.chats.map(c => (c.id === currentChatId ? mapper(c) : c)) }));
    const patchMsg = (mapper: (m: Message) => Message) =>
      patchChat(c => ({
        ...c,
        messages: c.messages.map(m => (m.id === asstMsg.id ? mapper(m) : m)),
      }));

    const applyEvent = (ev: { event: string; data: any }) => {
      // turn.start can re-key the chat to its server-assigned id
      if (ev.event === "turn.start" && ev.data?.chat_id != null) {
        const realId = String(ev.data.chat_id);
        if (realId !== currentChatId) {
          const oldId = currentChatId;
          currentChatId = realId;        // route all future patches to the new id
          set(st => ({
            chats: st.chats.map(c => (c.id === oldId ? { ...c, id: realId } : c)),
            activeChatId: st.activeChatId === oldId ? realId : st.activeChatId,
          }));
        }
      }
      patchMsg(m => {
        const trace = applyToTrace(m.trace ?? emptyTrace(), ev as StreamEvent);
        const content = ev.event === "generate.delta" ? m.content + ev.data.delta : m.content;
        return { ...m, content, trace };
      });
    };

    try {
      if (USE_MOCK_STREAM) {
        for await (const ev of mockTurn(text)) applyEvent(ev);
      } else {
        for await (const ev of api.streamChatTurn({ chat_id: serverChatId, message: text })) {
          applyEvent(ev);
          if (ev.event === "error") break;
        }
      }
      // update active chat meta locally (no refetch — keeps the in-memory trace)
      patchChat(c => ({
        ...c,
        preview: text,
        totals: {
          turns: c.totals.turns + 1,
          tokens: c.totals.tokens
            + (c.messages.find(m => m.id === asstMsg.id)?.trace?.generate?.tokensIn ?? 0)
            + (c.messages.find(m => m.id === asstMsg.id)?.trace?.generate?.tokensOut ?? 0),
        },
      }));
    } catch (err: any) {
      console.error("stream error", err);
      patchMsg(m => ({
        ...m,
        trace: {
          ...(m.trace ?? emptyTrace()),
          error: { stage: "transport", message: err?.message ?? String(err) },
        },
      }));
    } finally {
      set({ isStreaming: false });
    }
  },
}));

// ─────────────────────────────────────────────────────────
// Trace reducer (pure)
// ─────────────────────────────────────────────────────────
function applyToTrace(prev: Trace, ev: StreamEvent): Trace {
  const t: Trace = {
    ...prev,
    stages: { ...prev.stages },
    rerank: prev.rerank ? { ...prev.rerank } : undefined,
    generate: prev.generate ? { ...prev.generate, citations: [...prev.generate.citations] } : undefined,
  };

  const markActive = (k: StageKey) => {
    (Object.keys(t.stages) as StageKey[]).forEach(s => {
      if (t.stages[s].status === "active") t.stages[s] = { ...t.stages[s], status: "done" };
    });
    t.stages[k] = { ...t.stages[k], status: "active" };
  };
  const markDone = (k: StageKey, latencyMs?: number) => {
    t.stages[k] = { status: "done", latencyMs };
  };

  switch (ev.event) {
    case "stage.start": markActive(ev.data.stage as StageKey); break;
    case "query.transform":
      t.transform = {
        original:   ev.data.original,
        standalone: (ev.data as any).standalone,
        hyde:       ev.data.hyde,
        subQueries: ev.data.sub_queries,
      };
      markDone("transform", ev.data.latency_ms); break;
    case "retrieve.bm25":
      t.bm25 = { latencyMs: ev.data.latency_ms, results: ev.data.results };
      markDone("bm25", ev.data.latency_ms); break;
    case "retrieve.vector":
      t.vector = { latencyMs: ev.data.latency_ms, results: ev.data.results };
      markDone("vector", ev.data.latency_ms); break;
    case "retrieve.fuse":
      t.fuse = { latencyMs: ev.data.latency_ms, k: ev.data.k, results: ev.data.results };
      markDone("fuse", ev.data.latency_ms); break;
    case "rerank.in":
      t.rerank = { in: ev.data.count, candidates: ev.data.candidates, kept: [] }; break;
    case "rerank.out":
      if (t.rerank) {
        const scored = t.rerank.candidates.map((c, idx) => ({
          ...c,
          post: ev.data.scores[c.id] ?? c.pre,
          kept: ev.data.kept.includes(idx),
        }));
        t.rerank = { ...t.rerank, candidates: scored, kept: ev.data.kept, latencyMs: ev.data.latency_ms };
      }
      markDone("rerank", ev.data.latency_ms); break;
    case "context.assemble":
      t.context = { totalTokens: ev.data.total_tokens, budget: ev.data.budget, blocks: ev.data.blocks };
      markDone("context"); break;
    case "generate.start":
      t.generate = {
        text: "",
        citations: [],
        model: (ev.data as any)?.model,
      };
      break;
    case "generate.cite":
      t.generate = t.generate ?? { text: "", citations: [] };
      t.generate.citations = [...t.generate.citations,
        { cid: ev.data.cid, src: ev.data.src, preview: ev.data.preview, origin: ev.data.origin }];
      break;
    case "generate.delta":
      t.generate = t.generate ?? { text: "", citations: [] };
      t.generate = { ...t.generate, text: t.generate.text + ev.data.delta };
      break;
    case "generate.done":
      if (t.generate) {
        t.generate = {
          ...t.generate,
          tokensIn: ev.data.tokens_in, tokensOut: ev.data.tokens_out,
          latencyMs: ev.data.latency_ms, costUsd: ev.data.cost_usd,
          metrics: {
            mrr: ev.data.metrics.mrr,
            faithfulness: ev.data.metrics.faithfulness,
            contextPrecision: ev.data.metrics.context_precision,
          },
        };
      }
      markDone("generate", ev.data.latency_ms); break;
    case "turn.end":
      t.totalLatencyMs = ev.data.total_latency_ms; break;
    case "error":
      t.error = ev.data; break;
  }
  return t;
}
