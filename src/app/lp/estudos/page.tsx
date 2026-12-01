import type { Viewport } from "next";
import { accessOf, AdPage, meta, type SP } from "../../conheca/shared";
import { Icon } from "@/components/icons";
import "../../conheca/landing.css";

export const metadata = meta("Salvou o curso. Assistiu? — LinkBase", "O LinkBase mostra o que você guardou e não usou, e traz de volta cinco itens por semana para você decidir: usei, ainda quero ou arquivo.", "/lp/estudos");
export const viewport: Viewport = { themeColor: "#FFFFFF" };
export const dynamic = "force-dynamic";

const EXAMPLE: [string, string, string][] = [
  ["good", "Concluído", "Artigo sobre índices no banco de dados"],
  ["lime", "Em utilização", "Guia de contêineres no trabalho"],
  ["warn", "Parado há 2 meses", "Curso de aplicativos para celular"],
];

export default async function Page({ searchParams }: { searchParams: SP }) {
  const a = await accessOf(searchParams);
  return (
    <AdPage
      a={a}
      source="lp-estudos"
      light
      seal="Para quem salva curso e não volta"
      title="Salvou o curso."
      em="Assistiu?"
      lead="Artigo para ler depois, aula para ver no fim de semana, tutorial para quando sobrar tempo. O LinkBase mostra o que você guardou e não usou, e traz de volta poucos itens por semana para você decidir."
      visual={
        <figure className="lp-status" aria-label="Exemplo: itens com situação definida">
          {EXAMPLE.map(([k, s, t]) => (
            <div key={t}><span className={`seal ${k}`}>{s}</span><b>{t}</b></div>
          ))}
          <figcaption>Exemplo de situação dos itens</figcaption>
        </figure>
      }
      points={[
        ["check", "Diga para quê ao salvar", "Marque se é para estudar, testar ou avaliar. Depois marque o que virou prática e o que você concluiu."],
        ["clock", "Revisão da semana", "Cinco itens parados por vez, com uma pergunta só: estou usando, já usei, ainda quero ou arquivo?"],
        ["eye", "Meu uso", "Uma tela sua mostra quanto da biblioteca você aproveita, o que está parado e o que nunca experimentou."],
      ]}
      proofTitle="Sem culpa e sem perder nada"
      proof={[
        ["Arquivar não é apagar", "O item sai da frente e continua na busca, com as suas anotações."],
        ["Cinco por semana, não cinquenta", "A revisão não vira uma lista infinita de pendências para você fugir."],
        ["Sem pontos nem sequências", "Nada de prêmio por salvar mais. A medida é o que você usou, não o quanto acumulou."],
        ["Só você vê", "Seus números de uso não são compartilhados nem usados para publicidade."],
      ]}
      closing="Guardar é fácil. Voltar é o que importa."
    />
  );
}
