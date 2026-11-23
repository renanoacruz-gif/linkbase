import type { Viewport } from "next";
import { accessOf, AdPage, ExampleCard, meta, type SP } from "../../conheca/shared";
import "../../conheca/landing.css";

export const metadata = meta("Seu melhor prompt está perdido no histórico do chat — LinkBase", "Guarde prompts com versões, ao lado dos guias e repositórios que explicam como usar. Com a sua chave de IA, o assistente responde citando a sua biblioteca.", "/lp/prompts");
export const viewport: Viewport = { themeColor: "#FFFFFF" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: SP }) {
  const a = await accessOf(searchParams);
  return (
    <AdPage
      a={a}
      source="lp-prompts"
      light
      seal="Para quem trabalha com IA"
      title="Seu melhor prompt está perdido"
      em="no histórico do chat."
      lead="Você refina um prompt até ele ficar bom, usa uma vez e nunca mais acha. O LinkBase guarda cada prompt com versões, junto dos guias, repositórios e ferramentas que ensinam a usar."
      visual={
        <ExampleCard
          icon="prompt"
          callno="IA·0031"
          seals={[["lime", "Versão 3"], ["", "Guardado"]]}
          title="Resumo executivo de proposta"
          rows={[["Para que serve", "Transformar uma proposta longa em um resumo de uma página para a diretoria."], ["Como usar", "Cole a proposta no lugar indicado e ajuste o público-alvo."], ["Histórico", "Versão 3 (atual), versão 2 e versão 1 guardadas."]]}
          chips={["Negócios", "Prompt", "Reutilizável"]}
        />
      }
      points={[
        ["prompt", "Guarde com versões", "Cada ajuste vira uma versão nova sem apagar a anterior. Dá para voltar à que funcionava."],
        ["link", "Junto da referência", "Prenda o prompt ao guia, ao repositório ou à ferramenta de onde ele veio. Contexto e instrução ficam no mesmo lugar."],
        ["assistant", "Pergunte à sua biblioteca", "Com a sua chave de IA, o assistente responde citando os seus próprios itens, e separa o que é da sua biblioteca do que veio de fora."],
      ]}
      proofTitle="IA do seu jeito, não do nosso"
      proof={[
        ["A chave é sua", "Escolha o provedor que preferir. A IA vem desligada e só funciona com a chave que você configurar."],
        ["Nada sai sem você mandar", "Itens privados, como guias que exigem login, não são enviados a serviços externos."],
        ["Funciona sem IA nenhuma", "Fichas, busca e organização não dependem de provedor algum."],
        ["Seus prompts continuam seus", "Exporte tudo em JSON, CSV, HTML ou Markdown quando quiser."],
      ]}
      closing="Seus prompts, versionados."
    />
  );
}
