import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://shuvoxai.xyz"),
  openGraph: {
    title: "Enterprise Support Agent | Hybrid RAG & HITL Demo",
    description: "Production-ready AI Support Agent with Hybrid Search, Reranking, LangGraph HITL, and Automated Evals.",
    url: "https://shuvoxai.xyz",
    siteName: "Enterprise Support Agent",
    type: "website",
  },
  title: "Enterprise Support Agent | Hybrid RAG & HITL Demo",
  description: "Production-ready AI Support Agent with Hybrid Search, Reranking, LangGraph HITL, and Automated Evals.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full overflow-x-clip bg-zinc-950 text-zinc-100 antialiased`}
    >
      <body className="min-h-full w-full max-w-full overflow-x-clip bg-zinc-950 text-zinc-100 flex flex-col">
        {children}
      </body>
    </html>
  );
}
