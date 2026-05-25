import { useEffect, useState } from "react";
import { ChatList } from "./components/ChatList";
import { ChatPane } from "./components/ChatPane";
import { AboutPage } from "./components/AboutPage";
import { useStore } from "./state/store";

export default function App() {
  const [view, setView] = useState<"chat" | "about">("chat");

  const refreshChats     = useStore(s => s.refreshChats);
  const refreshDocuments = useStore(s => s.refreshDocuments);
  const refreshHealth    = useStore(s => s.refreshHealth);
  const refreshConfig    = useStore(s => s.refreshConfig);

  // boot
  useEffect(() => {
    refreshConfig();
    refreshChats();
    refreshDocuments();
    refreshHealth();
    const id = setInterval(refreshHealth, 30_000);
    return () => clearInterval(id);
  }, [refreshChats, refreshDocuments, refreshHealth, refreshConfig]);

  return (
    <>
      <div className="bg-glow" />
      <div className="bg-grain" />
      
      {view === "chat" ? (
        <div className="shell">
          <ChatPane />
          <ChatList />
        </div>
      ) : (
        <AboutPage onClose={() => setView("chat")} />
      )}

      {/* Floating Blueprint Link in the bottom right */}
      <button 
        className="blueprint-floating-link"
        onClick={() => setView(view === "chat" ? "about" : "chat")}
        title="View Architectural Blueprint"
      >
        <span>⌖</span>
        <span>{view === "chat" ? "System Blueprint" : "Back to Console"}</span>
      </button>
    </>
  );
}
