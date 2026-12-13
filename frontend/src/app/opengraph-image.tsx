import { ImageResponse } from "next/og";

export const alt = "Enterprise Support Agent | Hybrid RAG & HITL Demo";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "64px",
          background: "linear-gradient(135deg, #09090b 0%, #18181b 100%)",
          color: "#f4f4f5",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 24 }}>
          <div style={{ padding: "6px 14px", borderRadius: 999, background: "rgba(16,185,129,0.15)", color: "#34d399", fontSize: 20, fontWeight: 600 }}>
            Production AI Demo
          </div>
        </div>
        <div style={{ fontSize: 60, fontWeight: 800, lineHeight: 1.15, marginBottom: 20 }}>
          Enterprise Support Agent
        </div>
        <div style={{ fontSize: 28, color: "#a1a1aa", marginBottom: 40, maxWidth: 920 }}>
          Hybrid RAG (BM25 + Vector + Reranking), LangGraph HITL Approval Gates, Atomic Refund Lock &amp; Live Observability.
        </div>
        <div style={{ display: "flex", gap: 16, fontSize: 20, color: "#d4d4d8" }}>
          <div style={{ padding: "10px 18px", borderRadius: 10, border: "1px solid #27272a", background: "#09090b" }}>Hybrid RAG</div>
          <div style={{ padding: "10px 18px", borderRadius: 10, border: "1px solid #27272a", background: "#09090b" }}>LangGraph HITL</div>
          <div style={{ padding: "10px 18px", borderRadius: 10, border: "1px solid #27272a", background: "#09090b" }}>Live Cache &amp; Latency</div>
        </div>
      </div>
    ),
    { ...size }
  );
}
