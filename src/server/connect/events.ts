// Eventos internos do Connect. Hoje só há o contrato e o ponto de emissão: sem webhooks, sem fila, sem persistência.
// A entrega a terceiros (assinatura HMAC, replay, retentativas, histórico) exige tabela e aprovação — ver docs/integrations/ROADMAP.md.
// Regra de conteúdo: o corpo carrega identificadores e metadados mínimos. Nunca título, texto, anotações ou URL completa.
import { randomUUID } from "node:crypto";
import type { ConnectEvent, EventType } from "./contracts";

type Listener = (e: ConnectEvent) => void | Promise<void>;
const listeners = new Set<Listener>();

export function onEvent(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function makeEvent(type: EventType, userId: string, data: Record<string, unknown>): ConnectEvent {
  return { id: randomUUID(), type, version: 1, occurred_at: new Date().toISOString(), user_id: userId, data };
}

/** Falha de um ouvinte nunca derruba a requisição que a originou. */
export async function emit(type: EventType, userId: string, data: Record<string, unknown>): Promise<ConnectEvent> {
  const e = makeEvent(type, userId, data);
  for (const l of [...listeners]) {
    try {
      await l(e);
    } catch (err) {
      console.error("[connect:event]", type, (err as Error).message);
    }
  }
  return e;
}

/** Visão entregue a terceiros: sem o identificador interno do usuário. */
export const publicEvent = ({ user_id: _u, ...rest }: ConnectEvent) => rest;
