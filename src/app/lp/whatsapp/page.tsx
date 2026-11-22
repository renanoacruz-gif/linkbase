import { accessOf, AdPage, Ficha, meta, type SP } from "../../conheca/shared";
import "../../conheca/landing.css";

export const metadata = meta("Pare de mandar links para você mesmo — LinkBase", "Cole as mensagens ou importe a conversa do WhatsApp: o LinkBase separa cada link, descobre o que é e deixa tudo pesquisável.", "/lp/whatsapp");
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: SP }) {
  const a = await accessOf(searchParams);
  return (
    <AdPage
      a={a}
      source="lp-whatsapp"
      seal="Para quem guarda links no WhatsApp"
      title="Pare de mandar links"
      em="para você mesmo."
      lead="Aquela conversa só sua virou um depósito que ninguém consegue consultar. Cole as mensagens ou importe a conversa exportada: o LinkBase separa cada link, descobre o que é e deixa tudo pesquisável."
      visual={
        <div className="lp-chat">
          <div className="lp-bubbles" aria-label="Exemplo de mensagens enviadas para si mesmo">
            <span>https://github.com/mozilla/readability</span>
            <span>ver isso depois</span>
            <span>https://developer.mozilla.org/pt-BR/docs/Web/API/Fetch_API</span>
          </div>
          <div className="lp-arrow" aria-hidden>↓</div>
          <Ficha />
        </div>
      }
      points={[
        ["note", "Cole ou importe a conversa", "Funciona com mensagens copiadas e com o arquivo exportado pelo WhatsApp. Datas e contexto de cada mensagem são preservados."],
        ["book", "Cada link vira uma ficha", "O que é, o que faz, para que serve e como usar, com categoria e tipo. Sem você digitar nada."],
        ["search", "Ache pelo assunto", "Chega de rolar a conversa procurando pela data. Busque pelo que lembra e veja por que cada resultado apareceu."],
      ]}
      proofTitle="O que acontece com a bagunça"
      proof={[
        ["Links repetidos viram um só", "O mesmo endereço enviado três vezes é reconhecido e mesclado, sem perder suas anotações."],
        ["Mensagem sem link não se perde", "Vira um item pendente para você completar. O LinkBase nunca inventa endereços."],
        ["Link fora do ar é sinalizado", "Disponível, redirecionado, privado ou removido: o status aparece em cada ficha."],
        ["Continua seu", "Exporte tudo em JSON, CSV, HTML ou Markdown quando quiser. Nada é vendido nem usado para publicidade."],
      ]}
      closing="Sua conversa com você mesmo, organizada."
    />
  );
}
