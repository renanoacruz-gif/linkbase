import { accessOf, AdPage, Ficha, meta, type SP } from "../../conheca/shared";
import "../../conheca/landing.css";

export const metadata = meta("Feche as abas. Guarde o que importa — LinkBase", "Um clique salva a página com texto, trechos, imagens e print, até as que exigem o seu login. Depois é só buscar.", "/lp/abas");
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: SP }) {
  const a = await accessOf(searchParams);
  return (
    <AdPage
      a={a}
      source="lp-abas"
      seal="Extensão para Chrome e Edge"
      title="Feche as abas."
      em="Guarde o que importa."
      lead="Aba aberta não é lembrete. Com um clique, o LinkBase salva a página com texto, trechos destacados, imagens e print, até as que exigem o seu login. Depois é só buscar."
      visual={<Ficha />}
      points={[
        ["bolt", "Um clique ou um atalho", "Ícone na barra, botão direito ou Alt+Shift+S. A aba vai para a sua biblioteca e você pode fechar sem medo."],
        ["book", "Guarda o conteúdo, não só o endereço", "Texto legível, trecho selecionado, imagens, blocos de código e print da tela. Se a página sair do ar, a sua ficha fica."],
        ["search", "Reencontre em segundos", "Busque pelo assunto no app ou no painel lateral do navegador, sem sair da página em que está."],
      ]}
      proofTitle="Feita para confiar"
      proof={[
        ["Só lê quando você pede", "Nada é capturado em segundo plano. A leitura acontece no momento em que você salva."],
        ["Senhas e formulários ficam de fora", "Valores de campos, campos ocultos, tokens e scripts da página nunca são enviados."],
        ["Sites que você escolher nunca são lidos", "Coloque o banco e o que mais quiser na lista de exclusão."],
        ["Funciona sem conexão", "Salvou offline? A página entra na fila e é enviada sozinha quando a internet voltar."],
      ]}
      closing="Menos abas. Mais memória."
    />
  );
}
