import type { Metadata } from "next";

export const metadata: Metadata = { title: "Entrar" }; // o layout raiz acrescenta " · LinkBase"

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
