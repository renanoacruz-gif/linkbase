"use client";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Ficha } from "@/components/Ficha";
import { Icon } from "@/components/icons";

function Inner() {
  const id = useSearchParams().get("id") || "";
  const router = useRouter();
  return (
    <div className="content">
      <button className="btn ghost sm" style={{ marginBottom: 14 }} onClick={() => (history.length > 1 ? router.back() : router.push("/biblioteca"))}><Icon name="chevronLeft" /> Voltar</button>
      {id ? <Ficha key={id} id={id} /> : <p className="muted">Referência não informada.</p>}
    </div>
  );
}
export default function Page() {
  return <Suspense><Inner /></Suspense>;
}
