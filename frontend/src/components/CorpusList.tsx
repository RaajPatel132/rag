import { useEffect, useState } from "react";
import { useStore } from "../state/store";
import { AddDocumentModal } from "./AddDocumentModal";
import { DocumentDetail } from "./DocumentDetail";

export function CorpusList() {
  const documents = useStore(s => s.documents);
  const loading   = useStore(s => s.docsLoading);
  const error     = useStore(s => s.docsError);
  const refresh   = useStore(s => s.refreshDocuments);
  const removeDoc = useStore(s => s.removeDocument);

  const [modalOpen, setModalOpen] = useState(false);
  const [detailDoc, setDetailDoc] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <>
      <div className="aside-search corpus-actions">
        <button
          className="upload-btn"
          onClick={() => setModalOpen(true)}
          title="Ingest from Arxiv"
        >
          ＋ ingest from arxiv
        </button>
      </div>

      <div className="chats">
        {loading && documents.length === 0 && (
          <div className="aside-empty">loading corpus…</div>
        )}
        {error && (
          <div className="aside-empty error">{error}</div>
        )}
        {!loading && !error && documents.length === 0 && (
          <div className="aside-empty">
            no documents yet — ingest one to begin.
          </div>
        )}

        {documents.map(d => (
          <div
            key={d.document_id}
            className="doc-row"
            onClick={() => setDetailDoc({ id: d.document_id, name: d.document_name })}
            role="button"
            tabIndex={0}
          >
            <div className="doc-row-top">
              <div className="cr-title" title={d.document_name}>{d.document_name}</div>
              <button
                className="doc-delete"
                title="delete document"
                onClick={e => {
                  e.stopPropagation();
                  if (confirm(`Delete "${d.document_name}" from the corpus?`)) {
                    removeDoc(d.document_id);
                  }
                }}
              >×</button>
            </div>
            <div className="cr-prev">{d.content ? d.content.slice(0, 120) : ""}</div>
            <div className="cr-meta">
              <span className="mono-id">{d.document_id.slice(0, 14)}</span>
            </div>
          </div>
        ))}
      </div>

      {modalOpen && (
        <AddDocumentModal
          onClose={() => {
            setModalOpen(false);
            // Refresh once on close — catches stale state if the user
            // dismissed mid-stream before the SSE fired `complete`.
            refresh();
          }}
        />
      )}

      {detailDoc && (
        <DocumentDetail
          documentId={detailDoc.id}
          documentName={detailDoc.name}
          onClose={() => setDetailDoc(null)}
        />
      )}
    </>
  );
}
