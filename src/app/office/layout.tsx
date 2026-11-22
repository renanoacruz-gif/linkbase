import type { Metadata } from "next";
import "./office.css";

// Módulo administrativo: fora do Shell do app, fora do modo offline e sem indexação.
export const metadata: Metadata = { title: "Office", robots: { index: false, follow: false } };

export default function OfficeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
