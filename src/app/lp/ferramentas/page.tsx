import type { Viewport } from "next";
import { accessOf, AdPage, ExampleCard, meta, type SP } from "../../conheca/shared";
import "../../conheca/landing.css";

export const metadata = meta("A ferramenta que você precisa hoje, você já salvou ano passado — LinkBase", "Repositórios, SaaS e extensões viram fichas com tipo, preço, plataformas e alternativas gratuitas, lidos da própria página.", "/lp/ferramentas");
export const viewport: Viewport = { themeColor: "#FFFFFF" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: SP }) {
  const a = await accessOf(searchParams);
  return (
    <AdPage
      a={a}
      source="lp-ferramentas"
      light
      seal="Para quem garimpa ferramenta nova"
      title="A ferramenta que você precisa hoje,"
      em="você já salvou ano passado."
      lead="Repositórios, SaaS, extensões e modelos se acumulam até virarem uma lista que ninguém consulta. O LinkBase lê cada página e registra o que é, quanto custa, onde roda e que alternativa gratuita existe."
      visual={
        <ExampleCard
          icon="package"
          callno="DV·0108"
          seals={[["good", "Disponível"], ["", "Código aberto"]]}
          title="Ferramenta de linha de comando"
          rows={[["O que faz", "Converte e organiza arquivos em lote pelo terminal."], ["Preço", "Gratuito, licença MIT."], ["Onde roda", "Windows, macOS e Linux."], ["Relacionado", "Documentação oficial e site do projeto."]]}
          chips={["Desenvolvimento", "Repositório", "Multiplataforma"]}
        />
      }
      points={[
        ["package", "Ficha com o essencial", "Tipo, preço, plataformas e como instalar, lidos da própria página, não digitados por você."],
        ["merge", "Relações e alternativas", "Liga repositório, documentação e site oficial, e aponta semelhantes e alternativas gratuitas que já estão na sua biblioteca."],
        ["refresh", "Links vigiados", "Projeto abandonado, site fora do ar ou endereço mudado aparecem na ficha, em vez de você descobrir na hora da pressa."],
      ]}
      proofTitle="Leitura honesta"
      proof={[
        ["Lê a página, não inventa", "Preço e recursos vêm do que está publicado. Sem endereço completo, o item fica pendente em vez de ganhar um link inventado."],
        ["Nada é executado", "Comandos, scripts e instaladores encontrados nas páginas ficam guardados como texto."],
        ["Duplicados viram um só", "O mesmo projeto salvo pelo GitHub e pelo site é reconhecido e mesclado, sem perder suas anotações."],
        ["Repositório com contexto", "Para projetos no GitHub, a ficha traz linguagem, licença e o que é preciso para rodar."],
      ]}
      closing="Garimpe uma vez. Ache sempre."
    />
  );
}
