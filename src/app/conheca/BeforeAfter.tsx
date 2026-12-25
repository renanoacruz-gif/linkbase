"use client";
import { useState, type CSSProperties } from "react";

const KINDS = ["link", "guia", "repositório", "prompt", "PDF"];
// Posições soltas do "antes": cada tipo jogado num canto, como favoritos e abas esquecidas.
const LOOSE: [number, number, number][] = [[8, 18, -7], [52, 10, 5], [20, 54, 4], [60, 46, -5], [36, 76, -3]];

/**
 * Antes e depois (reel de efeitos de site, nº 2): a mesma biblioteca solta e organizada em fichas.
 * O controle é um <input type="range"> por cima: funciona com dedo, mouse, teclado e leitor de tela.
 * Não anima sozinho, então não depende de "reduzir movimento".
 */
export function BeforeAfter() {
  const [x, setX] = useState(50);
  return (
    <figure className="lp-ba" style={{ "--x": `${x}%` } as CSSProperties}>
      <div className="lp-ba-pane lp-ba-after" aria-hidden>
        {KINDS.map((k) => (
          <div key={k} className="lp-ba-row">
            <span className="seal lime">{k}</span>
            <span className="lp-ba-fields"><i>O que é</i><i>Para que serve</i><i>Como usar</i></span>
          </div>
        ))}
      </div>
      <div className="lp-ba-pane lp-ba-before" aria-hidden>
        {KINDS.map((k, i) => (
          <span key={k} className="lp-ba-loose" style={{ left: `${LOOSE[i][0]}%`, top: `${LOOSE[i][1]}%`, rotate: `${LOOSE[i][2]}deg` }}>
            <b>{k}</b><i /><i />
          </span>
        ))}
      </div>
      <span className="lp-ba-tag l" aria-hidden>Antes: salvo e perdido</span>
      <span className="lp-ba-tag r" aria-hidden>Depois: fichas no LinkBase</span>
      <span className="lp-ba-line" aria-hidden><span className="lp-ba-knob">‹ ›</span></span>
      <input
        type="range" min={0} max={100} value={x} onChange={(e) => setX(Number(e.target.value))}
        aria-label="Comparar antes e depois do LinkBase" aria-valuetext={`${x}% mostrando as fichas organizadas`}
      />
      <figcaption>Arraste a linha para comparar.</figcaption>
    </figure>
  );
}
