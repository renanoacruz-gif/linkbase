import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/icons";

export const metadata: Metadata = { title: "Termos e Privacidade" }; // o layout acrescenta " · LinkBase"
export const dynamic = "force-dynamic"; // lê SUPPORT_EMAIL, CONTROLLER_NAME e CONTROLLER_DOC em tempo de execução

const H = ({ id, children }: { id?: string; children: React.ReactNode }) => <h2 id={id} style={{ font: "600 calc(22 * var(--u))/1.2 var(--f-head)", margin: "36px 0 10px", scrollMarginTop: 24 }}>{children}</h2>;
const H3 = ({ children }: { children: React.ReactNode }) => <h3 style={{ font: "600 calc(16 * var(--u))/1.3 var(--f-head)", margin: "22px 0 6px" }}>{children}</h3>;
const P = ({ children }: { children: React.ReactNode }) => <p style={{ margin: "0 0 10px", color: "var(--ink-2)", maxWidth: "72ch" }}>{children}</p>;
const UL = ({ children }: { children: React.ReactNode }) => <ul style={{ margin: "0 0 10px", paddingLeft: 20, color: "var(--ink-2)", maxWidth: "72ch", display: "grid", gap: 4 }}>{children}</ul>;

export default function PrivacyPage() {
  const support = (process.env.SUPPORT_EMAIL || "").trim();
  const ctrlName = (process.env.CONTROLLER_NAME || "").trim();
  const ctrlDoc = (process.env.CONTROLLER_DOC || "").trim();
  const ctrl = ctrlName ? <>{ctrlName}{ctrlDoc ? <> ({ctrlDoc})</> : null}</> : <>o administrador da instalação (quem enviou o seu convite)</>;
  return (
    <div className="content" style={{ maxWidth: 860, paddingTop: 36 }}>
      <Link href="/" className="brand" aria-label="LinkBase — voltar" style={{ display: "inline-flex", alignItems: "center", gap: 10, marginBottom: 24 }}>
        <Logo size={28} /> <b style={{ font: "600 calc(18 * var(--u)) var(--f-head)" }}>LinkBase</b>
      </Link>
      <h1 style={{ font: "600 clamp(calc(28 * var(--u)),3.4vw,calc(40 * var(--u)))/1.05 var(--f-head)", margin: 0 }}>Termos de Uso e Política de Privacidade</h1>
      <p className="muted" style={{ margin: "8px 0 0" }}>Versão de 11/12/2026 (inclui a extensão do navegador). Este texto descreve como o LinkBase funciona tecnicamente e não substitui orientação jurídica.</p>
      <nav className="chips" style={{ margin: "18px 0 0" }} aria-label="Seções"><a className="chip" href="#termos">Termos de Uso</a><a className="chip" href="#privacidade">Política de Privacidade</a><a className="chip" href="#bases">Bases legais</a><a className="chip" href="#extensao">Extensão do navegador</a><a className="chip" href="#direitos">Seus direitos</a></nav>

      <H id="termos">Termos de Uso</H>
      <P>O LinkBase é uma biblioteca pessoal para guardar, organizar e reencontrar links, notas, documentos, prompts e referências. O cadastro é por convite do administrador ou aberto ao público, conforme a instalação; no cadastro aberto é preciso confirmar o e-mail.</P>
      <UL>
        <li><b>Idade mínima.</b> O LinkBase é para maiores de 18 anos. Não é um serviço direcionado a crianças e adolescentes, e quem tiver menos de 18 anos não deve criar conta. Se perceber que uma conta pertence a menor de idade, o administrador pode encerrá-la e apagar os dados.</li>
        <li><b>Sua conta é pessoal.</b> Guarde sua senha e não compartilhe seu acesso. Links de convite e de redefinição de senha são de uso único e dão acesso: envie-os somente à pessoa certa.</li>
        <li><b>O conteúdo é seu.</b> Você é responsável pelo que salva e deve ter o direito de guardar e usar esse material. Não use o LinkBase para armazenar conteúdo ilegal ou que viole direitos de terceiros.</li>
        <li><b>Respeito aos sites.</b> O servidor do LinkBase lê páginas públicas para resumi-las e não contorna login nem bloqueios anti-robô. A extensão do navegador é diferente: ela lê, no seu navegador, o que você abre e manda salvar, inclusive páginas em que você está logado (e-mail, intranet, painéis), e envia o texto legível e o print (se marcado, ou se a página não pôde ser lida) ao seu servidor LinkBase; veja a seção da extensão. Comandos e scripts encontrados nas páginas nunca são executados.</li>
        <li><b>Uso do serviço.</b> Não tente acessar dados de outras contas, sobrecarregar o servidor ou burlar os limites de uso. O administrador pode suspender contas que façam isso.</li>
        <li><b>Disponibilidade.</b> O serviço é oferecido como está, sem garantia de disponibilidade contínua. Exporte seus dados periodicamente em Configurações → Importação, exportação e backup.</li>
        <li><b>Resumos e classificações</b> são gerados automaticamente (por regras e, se você ativar, por IA) e podem conter erros. Confira a fonte original antes de decidir com base neles.</li>
        <li><b>Planos e limites.</b> O plano Grátis tem limites de uso (itens, armazenamento e capturas completas pela extensão). Ao atingir um limite, novos itens são bloqueados, mas nada do que você já guardou é apagado, e leitura, busca, edição e exportação continuam funcionando. Se você tocar em “Avise-me quando abrir” (plano Pro em lançamento), guardamos esse pedido (sua conta e o ponto da tela em que você tocou) só para avisar no seu e-mail quando o Pro abrir e para saber quanta gente o quer; você cancela o pedido na mesma tela.</li>
        <li><b>Encerramento.</b> Você pode excluir sua conta a qualquer momento em Configurações → Conta.</li>
      </UL>

      <H id="privacidade">Política de Privacidade</H>
      <H3>Quem é o responsável pelos dados</H3>
      <P>O controlador, responsável pelas decisões sobre o tratamento dos seus dados pessoais, é {ctrl}. Os contatos para tirar dúvidas e exercer seus direitos estão em “Seus direitos”.</P>
      <H3>Quais dados guardamos</H3>
      <UL>
        <li><b>Cadastro:</b> e-mail, nome (opcional) e a senha, guardada apenas como hash (nunca em texto). Contas abertas que nunca confirmam o e-mail são removidas após 7 dias.</li>
        <li><b>Sua biblioteca:</b> endereços salvos, títulos, resumos, texto lido das páginas, notas, tags, projetos, coleções, prompts, histórico de alterações e as conversas com o assistente.</li>
        <li><b>Arquivos</b> que você enviar (PDFs e documentos) e o texto extraído deles. Ficam privados por padrão.</li>
        <li><b>Capturas pela extensão do navegador</b>, somente quando você aciona o salvamento: texto legível da página, dados estruturados, trecho selecionado, imagens, vídeos, código e, se você permitir, uma captura de tela. A extensão não envia valores de formulários, campos ocultos, tokens nem scripts, e respeita sua lista de domínios excluídos.</li>
        <li><b>Configurações</b>, incluindo chaves de provedores de IA que você cadastrar (guardadas cifradas) e registros de uso de IA.</li>
        <li><b>Técnicos:</b> sessões de login (com o navegador usado e a data de acesso), tokens da extensão (apenas o hash) e contadores temporários de limite de uso, que podem incluir o endereço IP.</li>
      </UL>
      <H3>Para que usamos</H3>
      <P>Apenas para operar o LinkBase: autenticar você, ler e organizar o que você salva, pesquisar, sincronizar entre dispositivos, proteger o serviço contra abuso e, se você ativar, usar IA. Não vendemos dados, não fazemos publicidade e não criamos perfis comerciais.</P>
      <H3>Em que se baseia cada uso</H3>
      <P>Cada finalidade tem uma base legal da LGPD (art. 7º). O detalhe está em <a href="#bases">Bases legais</a>.</P>
      <H3>Quem enxerga seus dados</H3>
      <UL>
        <li>Cada conta enxerga apenas a própria biblioteca. Nada é público nem compartilhado entre contas.</li>
        <li>O administrador vê, no painel, quem tem conta, a data de cadastro e quantos itens cada pessoa guardou, mas não o conteúdo das bibliotecas pelo painel. Por operar o banco de dados e a hospedagem, o administrador tem, tecnicamente, acesso à infraestrutura onde os dados ficam.</li>
      </UL>
      <H3>Serviços externos envolvidos</H3>
      <UL>
        <li><b>Hospedagem e banco de dados:</b> Cloudflare (aplicação) e Neon (banco de dados PostgreSQL, região Ohio, EUA). Seus dados são, portanto, armazenados e tratados fora do Brasil (transferência internacional; veja a seção abaixo).</li>
        <li><b>Páginas que você salva:</b> o servidor acessa o endereço informado para ler a página e, em repositórios do GitHub, consulta a API pública do GitHub. O site salvo recebe a requisição do servidor.</li>
        <li><b>Ícones dos sites:</b> seu navegador carrega o ícone de cada site salvo diretamente do site de origem, sem enviar a página de origem (referrer).</li>
        <li><b>Fontes de texto:</b> o navegador carrega fontes do Google Fonts ao abrir o LinkBase.</li>
        <li><b>Provedores de IA (opcional):</b> só se você ativar e cadastrar a sua chave. Nesse caso, trechos do conteúdo podem ser enviados ao provedor escolhido. Conteúdo marcado como privado não é enviado a provedores externos, a menos que você permita expressamente em Configurações → Privacidade.</li>
        <li><b>E-mail (opcional):</b> se o administrador ativar o envio de e-mails, o endereço informado no cadastro, em “Esqueci minha senha” e na lista de espera é usado apenas para enviar o link de confirmação, de redefinição ou de convite (e, se o convite da lista de espera não for usado, até dois lembretes sobre ele), pelo provedor de e-mail configurado (Resend). Não enviamos mensagens de marketing.</li>
        <li><b>Lista de espera:</b> quem pede acesso pelas páginas públicas informa o e-mail e, se quiser, o número de WhatsApp. Guardamos o endereço, a página de origem e os parâmetros de campanha do link (utm) para enviar o convite e saber de onde veio o pedido. Se o convite não for usado, enviamos por e-mail no máximo dois lembretes (por volta do 3º e do 6º dia, antes de ele vencer); eles falam só do convite e param quando a conta é criada ou o convite é revogado. O WhatsApp é opcional e só é guardado se você marcar a autorização; serve apenas para o administrador lhe enviar o convite de acesso (ele abre a conversa no próprio aparelho e envia a mensagem) e é apagado quando a sua conta é criada. Não enviamos publicidade. Para sair da lista ou apagar o número, peça ao administrador. A base legal é o seu consentimento (LGPD, art. 7º, I), que você pode revogar a qualquer momento.</li>
        <li><b>Reuso dos seus itens:</b> guardamos a data da última vez em que você abriu cada ficha e quantas vezes abriu, para mostrar em “Meu uso” o que está parado e sugerir o resgate semanal. Esses números são só seus e somem com o item ou com a conta.</li>
      </UL>
      <H3>Cookies e armazenamento no dispositivo</H3>
      <P>Usamos um cookie de sessão necessário ao login. Para funcionar offline, o LinkBase guarda cópias da sua biblioteca no armazenamento do navegador e no cache do aplicativo. Ao usar “Sair” com alterações ainda não enviadas, o aplicativo avisa e, se você confirmar, apaga essas alterações do aparelho. Se a sessão cair antes disso e outra conta entrar no mesmo aparelho, as alterações pendentes da conta anterior ficam guardadas no aparelho, sem ser enviadas nem exibidas, por até 14 dias, e depois são apagadas. Em aparelho compartilhado, use “Sair” e confirme o descarte do que estiver pendente. Não usamos cookies de publicidade nem de rastreamento.</P>
      <H3>Segurança</H3>
      <P>Senhas são guardadas com hash e sal; chaves de IA, cifradas; os tokens de convite, de redefinição e da extensão são guardados apenas como hash; as conexões usam HTTPS; há limites de tentativas de login e de uso. Nenhum sistema é totalmente imune a falhas: avise o administrador se notar algo estranho.</P>
      <H3>Transferência internacional</H3>
      <P>Cloudflare, Neon e, se ativado, Resend e os provedores de IA que você escolher tratam dados fora do Brasil. A transferência é necessária para operar o serviço que você usa ou autorizou. Você pode pedir informações sobre esses fornecedores pelo contato de “Seus direitos”.</P>
      <H3>Incidentes de segurança</H3>
      <P>Se houver um incidente que possa acarretar risco ou dano relevante aos seus dados, avisaremos você e a Autoridade Nacional de Proteção de Dados (ANPD) nos prazos da regulamentação, com o que aconteceu, quais dados foram afetados e o que fazer. Todo incidente é registrado internamente.</P>
      <H3>Por quanto tempo guardamos</H3>
      <P>Enquanto sua conta existir. Ao excluir um item, ele vai para a Lixeira junto com seus arquivos, prints e imagens, e fica lá até você agir: nada é apagado automaticamente. Em Lixeira, “Excluir definitivamente” ou “Esvaziar Lixeira” (sempre com confirmação) apagam o item e esses arquivos do banco de dados na hora; sem isso, eles continuam guardados. Ao excluir a conta, a biblioteca e os dados associados são apagados do banco de dados na hora; cópias de segurança mantidas pelos provedores de hospedagem podem persistir por um curto período até serem renovadas.</P>

      <H id="extensao">Extensão do navegador (Chrome)</H>
      <P>A extensão “LinkBase — Salvar no cofre” é opcional e só funciona depois de conectada à sua conta. Seu código está todo dentro do pacote publicado: ela não carrega nem executa código remoto.</P>
      <H3>O que sai do seu navegador, e quando</H3>
      <UL>
        <li><b>Ao salvar (por você):</b> clicar no ícone, usar o atalho ou o menu de contexto envia ao seu LinkBase o endereço da página, o título, o texto legível, metadados e dados estruturados, o trecho selecionado, endereços de imagens, vídeos e blocos de código e, só se você marcar, uma captura de tela. Nada é lido de uma página antes dessa ação.</li>
        <li><b>Nunca enviados:</b> valores de formulários, campos ocultos, tokens, senhas, scripts, cookies e dados de outros sites abertos. Domínios da sua lista de exclusão não são lidos nem consultados.</li>
        <li><b>Selo “já salvo” (opcional, desligado por padrão):</b> se você ligá-lo nas opções e conceder a permissão de ver as abas, o endereço de cada página que você abrir é consultado no seu LinkBase para saber se ela já está salva. Isso é um histórico de navegação em potencial: por isso fica desligado, pode ser desligado a qualquer momento e respeita a lista de exclusão. O resultado fica apenas na memória da sessão do navegador (30 minutos) e o servidor não guarda essas consultas.</li>
        <li><b>Fila offline:</b> sem conexão, a captura fica guardada no navegador e é reenviada automaticamente (verificação a cada 5 minutos).</li>
      </UL>
      <H3>Para onde vai</H3>
      <P>Somente para o servidor do LinkBase ao qual você conectou a extensão (por padrão, getlinkbase.app), com HTTPS e um token próprio, que você revoga a qualquer momento em Configurações. Os dados não vão a anunciantes, corretores de dados ou terceiros, não são vendidos, não são usados para publicidade, crédito ou perfilamento e não são lidos por pessoas, exceto com o seu consentimento (por exemplo, suporte que você pedir), para segurança e combate a abuso ou por obrigação legal. Eles são usados exclusivamente para entregar as funções que você usa na extensão.</P>
      <H3>Permissões que a extensão pede, e por quê</H3>
      <UL>
        <li><b>activeTab e scripting:</b> ler a aba atual somente quando você aciona o salvamento.</li>
        <li><b>storage e unlimitedStorage:</b> guardar suas opções, o token e a fila offline no navegador.</li>
        <li><b>contextMenus:</b> o item “Salvar no LinkBase” no clique direito.</li>
        <li><b>sidePanel:</b> o painel lateral para buscar na biblioteca.</li>
        <li><b>alarms:</b> reenviar a fila offline a cada 5 minutos.</li>
        <li><b>Acesso ao servidor do LinkBase:</b> falar com a sua conta.</li>
        <li><b>Opcionais, pedidas só quando você usa a função:</b> ver as abas (selo “já salvo” e “Salvar todas as abas desta janela”, recurso do plano Pro) e ler o conteúdo incorporado de outros domínios dentro da página (quando você clica em “Ler conteúdo incorporado”, só para os domínios listados no pedido).</li>
      </UL>
      <P>Para parar: desconecte em Configurações → Integrações (revoga o token), remova a extensão no Chrome e, se quiser, exclua a conta. Capturas já salvas ficam na sua biblioteca até você apagá-las.</P>

      <H id="bases">Bases legais</H>
      <P>Resumo, por finalidade, da base da LGPD (art. 7º) em que cada tratamento se apoia:</P>
      <UL>
        <li><b>Conta, biblioteca, busca, sincronização e arquivos:</b> execução do contrato (termos de uso) a pedido seu.</li>
        <li><b>IA com a sua chave, captura de tela da extensão, selo “já salvo”, número de WhatsApp na lista de espera:</b> seu consentimento, que você revoga quando quiser (desligando o recurso ou pedindo a exclusão).</li>
        <li><b>E-mails de confirmação, redefinição e convite, e os lembretes do convite:</b> execução do contrato e procedimentos preliminares a pedido seu (cadastro ou lista de espera).</li>
        <li><b>Segurança, limites de uso e prevenção de abuso (inclui endereço IP em contadores temporários):</b> legítimo interesse de proteger o serviço e as contas, com o mínimo de dados necessário.</li>
        <li><b>Registro de incidentes e atendimento a autoridades:</b> cumprimento de obrigação legal ou regulatória.</li>
      </UL>

      <H id="direitos">Seus direitos</H>
      <P>Nos termos da Lei Geral de Proteção de Dados (LGPD), você pode a qualquer momento:</P>
      <UL>
        <li><b>Acessar e levar seus dados:</b> Configurações → Importação, exportação e backup (JSON, CSV, HTML ou Markdown).</li>
        <li><b>Corrigir:</b> editar suas fichas, anotações e seus dados de conta.</li>
        <li><b>Excluir:</b> apagar itens individualmente ou toda a conta em Configurações → Conta → Excluir conta.</li>
        <li><b>Revogar permissões:</b> desligar a IA, remover chaves, revogar a extensão e encerrar sessões.</li>
        <li><b>Pedir informações</b> sobre com quem os dados são compartilhados, sobre a possibilidade de não consentir e sobre as consequências, e opor-se a um tratamento feito sem consentimento quando houver descumprimento da lei.</li>
        <li><b>Reclamar à ANPD</b> (gov.br/anpd), se entender que seus direitos não foram atendidos.</li>
        <li><b>Tirar dúvidas ou fazer pedidos</b> {support ? <>por e-mail em <a href={`mailto:${support}`}>{support}</a>, ou ao administrador da instalação.</> : "ao administrador da instalação (quem enviou o seu convite)."}</li>
      </UL>
      <P>Esta política pode ser atualizada; a data da versão fica no topo desta página.</P>
      <p style={{ marginTop: 28 }}><Link className="btn" href="/">Voltar ao LinkBase</Link></p>
    </div>
  );
}
