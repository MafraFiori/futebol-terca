# Especificação Técnica — App "Dez ou Dois"

> **Nome:** o app se chama **Dez ou Dois** ("dez minutos ou dois gols"). **Futebol de Terça** é o nome do primeiro grupo; cada grupo tem o seu (seção 7.0, Geral). Com sessão num grupo, a tela mostra o nome do grupo; nas telas públicas e nos e-mails da conta, o do app. O repositório e o endereço no Render continuam `futebol-terca`.

- **Stack:** SAP CAP (Node.js) · SAPUI5 Fiori **freestyle** com **Smart Controls** (OData V2) · PostgreSQL · Render · GitHub
- **Versão:** 1.6 (multi-grupo) · **Data:** 21/12/2026
- **Mudança da v0.2:** frontend deixa de usar Fiori Elements e passa a ser Fiori freestyle (XML views + controllers próprios), com smart controls para toda exibição e entrada de dados.
- **Mudança da v0.3:** onde não há smart control adequado, a interface usa controles visuais do SAPUI5 (cards, tiles, avatares, estrelas, barras de progresso, ilustrações) para ficar mais amigável, principalmente no celular. Ver decisão D2 e seção 6.0.1.
- **Mudança da v1.0:** decisões fechadas (seção 1.5): plano gratuito, e-mail via API do Gmail, jogo e churrasco independentes, **convidados** trazidos por jogadores, jogador avulso com diária, votação só de quem confirmou, inadimplência só com lembrete.
- **Mudança da v1.1:** nova **Central de Configurações** (seção 7.0): tudo que pode variar virou parâmetro editável pelo admin, inclusive bloqueio por inadimplência, multas e faltas (desligados por padrão).
- **Mudança da v1.2:** banco definido como **Render Postgres Free**, com rotina de renovação a cada 30 dias (seção 9.5).
- **Mudança da v1.3:** **cadastro de eventos genérico** (seção 7.0.1): tipos configuráveis (jogo, churrasco, confraternização de fim de ano, outros), valor por pessoa com faixas de preço (jogador, convidado, criança), rateio de custo total ou gratuito, eventos independentes ou vinculados ao jogo.
- **Mudança da v1.4:** **dia do jogo** com check-in e **sorteio de times** equilibrado e configurável (seção 7.0.2); **artilharia e assistências** lançadas pelos jogadores, com rankings (seção 7.0.3).
- **Mudança da v1.5:** **sem arquivos CSV**: opções de status/tipo **prefixadas no campo** com `enum` (como valores fixos de domínio no ABAP); padrões de configuração como `default` no campo; dados iniciais e de exemplo por seed em código (seção 4.0).
- **Mudança da v1.6:** **multi-grupo** (seção 11): o app abre para outros grupos. Uma conta por pessoa, membro de quantos grupos quiser; qualquer pessoa cria um grupo; os dados de cada grupo ficam isolados.

---

## 1. Visão geral

### 1.1 Objetivo
Organizar o futebol semanal de terça-feira: presença no jogo e no churrasco, mensalidades e pagamentos via PIX, avaliação entre jogadores (rating) e administração do grupo.

### 1.2 Escopo
| App | Público | Funções principais |
|---|---|---|
| **App do Jogador** | Todos os jogadores ativos | Login, recuperação de senha, home com perfil e rating, votação pós-jogo, financeiro (consultar e pagar via PIX), confirmação de jogo e de churrasco, notificações |
| **App do Administrador** | Jogadores com papel `Admin` | Cadastro e convite de jogadores, eventos (jogo/churrasco), chaves PIX, aprovação de pagamentos, redefinição de senha, promoção a admin, painel e funcionalidades extras (seção 8) |

### 1.3 Premissas e restrições
- Backend 100% **SAP CAP Node.js** (`@sap/cds` 9.x) com **`@cap-js/postgres`**.
- Frontend em **SAPUI5 Fiori freestyle**: um app UI5 por papel (Jogador e Admin), cada um com XML views, controllers, router e i18n próprios. **Nada de Fiori Elements** (sem templates List Report/Object Page/Overview Page).
- Toda exibição e entrada de dados usa **Smart Controls** (`sap.ui.comp`): `SmartFilterBar`, `SmartTable`, `SmartForm`, `SmartField`, `SmartChart`, `SmartVariantManagement`, `SmartLink`, `SmartMultiInput`. Os smart controls são guiados por anotações CDS (LineItem, SelectionFields, FieldGroup, ValueList etc.), então o backend continua anotado.
- Hospedagem no **Render** (Web Service + PostgreSQL gerenciado). **Sem SAP BTP** → sem XSUAA, sem Launchpad Service, sem Destination/Alert Notification. Autenticação, e-mail e agendamentos são resolvidos dentro da própria app (seção 3).
- Código-fonte em **repositório GitHub** com CI/CD (seção 9).

### 1.4 Decisões de arquitetura que precisam do seu OK

**D1 — Smart controls exigem OData V2.**
Os smart controls (`sap.ui.comp`) só funcionam com `sap.ui.model.odata.v2.ODataModel`. O CAP expõe OData V4 nativamente; para V2 usamos o adapter da comunidade **`@cap-js-community/odata-v2-adapter`**, que publica os mesmos serviços em `/odata/v2/...`. A biblioteca `sap.ui.comp` está estável, mas a SAP não a evolui mais (o sucessor é `sap.ui.mdc`). Para um app pessoal isso não é problema, só não espere recursos novos.

**D2 — Smart controls para dados, controles visuais do SAPUI5 para o resto (aprovado).**
Smart controls cobrem **dados tabulares e formulários** (filtro, tabela, formulário, campo, gráfico, variantes). Não existem smart controls para layout, navegação ou elementos visuais. Regra:
- **Listas, filtros e formulários de cadastro/edição → sempre smart control** (`SmartFilterBar`, `SmartTable`, `SmartForm`, `SmartField`, `SmartChart`, `SmartVariantManagement`). Nenhum `sap.m.Table` ou `sap.m.Input` solto para dados de negócio.
- **Layout e navegação → `sap.m` / `sap.f` / `sap.tnt` / `sap.uxap`:** `tnt.ToolPage`, `tnt.ToolHeader`, `tnt.SideNavigation`, `f.DynamicPage`, `uxap.ObjectPageLayout`, `f.GridContainer`, `Dialog`, `Toolbar`, `IconTabBar`, `Wizard`.
- **Elementos visuais amigáveis, liberados onde smart control não serve ou deixa a tela "corporativa" demais** (detalhes na seção 6.0.1): `f.Card` com cabeçalhos numéricos, `GenericTile` + `NumericContent`/`TileContent`, `f.Avatar`/`AvatarGroup`, `RatingIndicator`, `ObjectStatus`/`GenericTag`, `ProgressIndicator`/`RadialMicroChart` (`sap.suite.ui.microchart`), `IllustratedMessage`, `MessageStrip`, `Image` (QR Code), `upload.UploadSet`, `SegmentedButton`, `Input type=Password`.
- Esses controles **leem do mesmo ODataModel V2** (binding normal), então não há modelo paralelo nem regra de negócio no frontend.

**D2.1 — Um app por papel, com menu lateral próprio.**
Cada app (Jogador e Admin) é um único componente UI5 freestyle com:
- Rotas públicas: **Login**, **Esqueci a senha**, **Redefinir senha**, **Aceitar convite**.
- Rotas protegidas dentro de um `sap.tnt.ToolPage` + `SideNavigation` (menu à esquerda). Cada item do menu é uma rota/view do mesmo app, sem `ComponentContainer` e sem Launchpad. A navegação fica mais simples do que na v0.1.
- Um guard no router (`attachBeforeRouteMatched`) checa a sessão (`GET /auth/me`) e manda para o Login se não houver sessão.

**D2.2 — Sem draft.**
O draft do CAP foi pensado para o Fiori Elements e é trabalhoso de usar em freestyle V2. As edições usam o modo editável do `SmartForm`/`SmartTable` com **grupos deferidos** do ODataModel (`setDeferredGroups` + `submitChanges`), e as operações de negócio são **actions/function imports** (`oModel.callFunction`). Validações ficam no backend (`srv.before('UPDATE', ...)`).

**D3 — "Enviar a senha por e-mail".**
Senhas serão armazenadas com **hash (bcrypt)**, então é impossível (e inseguro) reenviar a senha original. Proposta: o fluxo "Esqueci a senha" valida e-mail + CPF + data de nascimento e envia um **link de redefinição** (token de uso único, expira em 30 min). Alternativa aceitável: enviar **senha temporária** com troca obrigatória no próximo login. **Decidido: link de redefinição.**

### 1.5 Decisões fechadas
| # | Tema | Decisão |
|---|---|---|
| 1 | Recuperação de senha | Link de redefinição por e-mail (token único, 30 min) |
| 2 | Hospedagem | **Plano gratuito.** Web Service Free + **Render Postgres Free**, com rotina de renovação do banco antes dos 30 dias (seção 9.5). Consequências tratadas nas seções 3.3, 3.6, 9.4 e 9.5 |
| 3 | E-mail | **API do Gmail (HTTPS) com uma conta Gmail do grupo**; plano B: Brevo (API, gratuito). SMTP não funciona no plano gratuito do Render |
| 4 | Jogo x churrasco | Eventos **independentes**: dá para ir só ao jogo, só ao churrasco ou aos dois. Cada jogador pode **levar convidados** para o jogo e/ou o churrasco |
| 5 | Quem vota | Apenas quem **confirmou** presença no jogo (convidados não votam nem são votados) |
| 6 | Votação | Anônima, janela de 48h, rating exibido após 3 jogos avaliados, craque da partida opcional |
| 7 | Avulso | Existe jogador avulso (com login) que **paga diária por jogo** confirmado |
| 8 | Inadimplência | **Apenas lembretes por padrão.** Bloqueio, multa e suspensão existem como **parâmetros desligados** na Central de Configurações |
| 10 | Eventos | Tipos de evento cadastráveis pelo admin; cobrança por pessoa (com faixas), rateio ou gratuita; evento social independente ou vinculado ao jogo (seção 7.0.1) |
| 11 | Sorteio de times | No dia do jogo, só entre quem fez check-in; modo equilibrado por padrão (força = rating), jogadores por time configuráveis, variedade e transparência (seção 7.0.2) |
| 12 | Artilharia/assistências | Lançadas pelo próprio jogador, assistência creditada a quem foi indicado, contestação em 24h; rankings por temporada (seção 7.0.3) |
| 13 | Listas de valores | `enum` no próprio campo (sem tabela, sem CSV); dropdown via entidade genérica `FixedValues` lida do modelo; mudar opções = PR + deploy (seção 4.0) |
| 9 | Configurabilidade | Toda regra que pode variar é parâmetro na Central de Configurações (seção 7.0), sem valor fixo no código |

---

## 2. Benchmark de apps similares e soluções propostas

Apps analisados: **Chega+** (o mais popular do segmento no Brasil, anuncia mais de 1 milhão de usuários), **Pelada+**, **FutMatch**, **Futebol Society**, **Sorteio de Times – Futebol**, **Futbora**.

| Padrão observado no mercado | Como os concorrentes fazem | O que propomos para o nosso app |
|---|---|---|
| Confirmação de presença | Lista com limite de vagas, separação goleiro/linha e **lista de espera automática** (Chega+) | Vagas por evento (linha/goleiro), lista de espera com promoção automática quando alguém desiste, prazo de confirmação |
| Mensalistas x convidados | Chega+ gerencia mensalistas e convidados separadamente | Tipo de jogador `MENSALISTA` / `AVULSO` (avulso paga diária por jogo) + **convidados** trazidos por qualquer jogador, para o jogo ou o churrasco |
| Churrasco pós-jogo | Chega+ gerencia confirmação, tipo de pagamento e custos do churrasco | Evento `CHURRASCO` vinculado ao jogo do dia, com PIX próprio e prestação de contas |
| Sorteio equilibrado de times | Recurso central em praticamente todos (por nota, posição e ordem de chegada) | Sorteio usando o **rating** do nosso sistema de votação + posição (seção 8) |
| Estatísticas e ranking | Gols, assistências, presença, artilheiro, "garçom" | Registro de gols/assistências e **craque da partida** na votação |
| Controle financeiro | Receitas, despesas, carteira por jogador, "quem pagou ou não" | Cobranças, aprovação de comprovante, **caixa do grupo** com despesas (quadra, bola, coletes) |
| Agenda | Avaliações de usuários do Chega+ pedem sincronia com o calendário do celular | Botão "Adicionar ao calendário" (.ics) em cada evento |
| Convite | Link via WhatsApp | Convite por e-mail (requisito) + texto pronto para WhatsApp |
| Monetização | Sorteio e recursos bloqueados atrás de assinatura geram reclamações | App próprio, sem paywall |

---

## 3. Arquitetura

### 3.1 Visão de componentes
```
 Navegador (desktop/mobile)
 ├─ /player  → App freestyle Jogador (login + ToolPage + views com smart controls)
 └─ /admin   → App freestyle Admin   (login + ToolPage + views com smart controls)
        │  OData V2 (/odata/v2/...)  — cookie de sessão HttpOnly
        ▼
 Render Web Service (Node 20+)
 ├─ CAP server (cds-serve)
 │   ├─ AuthService   (anônimo)      login, esqueci senha, convite
 │   ├─ PlayerService (@requires Player)
 │   ├─ AdminService  (@requires Admin)
 │   └─ JobsService   (protegido por segredo) lembretes, cobranças, votação
 ├─ odata-v2-adapter
 ├─ Middleware de autenticação JWT (custom auth)
 └─ libs: pix.js (BR Code + QR), mailer.js, ics.js
        │
        ├─ Render PostgreSQL (@cap-js/postgres)
        ├─ Gmail API (HTTPS, OAuth2) — plano B: Brevo API
        └─ GitHub Actions (cron) → chama JobsService
```
Um único Web Service serve backend e os apps UI5 estáticos (pasta `app/`), sem CORS.

### 3.2 Autenticação e autorização
- `cds.requires.auth = { kind: "custom", impl: "srv/lib/auth.js" }`.
- `AuthService.login(email, senha)` valida o hash bcrypt e grava um **JWT em cookie `HttpOnly; Secure; SameSite=Strict`** (expira em 7 dias, com refresh deslizante). Cookie é melhor que header Bearer aqui porque os smart controls disparam requests OData sozinhos (metadata, $batch, value helps), e o cookie vai junto automaticamente, sem precisar injetar headers.
- Endpoint auxiliar `GET /auth/me` (fora do OData) devolve `{ id, nome, isAdmin, mustChangePassword }` para o guard de rotas do app.
- O middleware lê o cookie e cria `req.user = new cds.User({ id: playerId, roles: ['Player'] (+ 'Admin') })`.
- Autorização via `@requires` / `@restrict` com `where: 'player_ID = $user'` (cada jogador só vê os próprios dados).
- Proteções: rate limit no login e no esqueci-senha (`express-rate-limit`), bloqueio temporário após 5 tentativas, `helmet`, mensagens genéricas ("se os dados conferirem, você receberá um e-mail") para não revelar quais e-mails existem.
- Jogador com `status = INATIVO` não autentica.

### 3.3 E-mail (gratuito)
- **Restrição:** desde setembro/2025 o Web Service gratuito do Render **bloqueia as portas SMTP (25, 465 e 587)**. Portanto `nodemailer` + `smtp.gmail.com` com senha de app **não funciona** no plano gratuito. Todo envio vai por **API HTTPS (porta 443)**.
- **Opção escolhida: API do Gmail** com uma conta Gmail dedicada ao grupo (ex.: `futeboldeterca.xxx@gmail.com`; evite usar a conta pessoal). Custo zero, limite de ~500 e-mails/dia de uma conta Gmail comum (sobra muito) e boa entrega, porque o e-mail sai pelos servidores do próprio Google.
  - Configuração única: projeto no Google Cloud → ativar a Gmail API → tela de consentimento OAuth (tipo *Externo*, com a própria conta do grupo como usuária) → **publicar em "Em produção"** (em "Teste" o refresh token expira em 7 dias) → criar cliente OAuth → gerar o **refresh token** uma vez (OAuth Playground) com o escopo `https://www.googleapis.com/auth/gmail.send`.
  - Variáveis no Render: `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `MAIL_FROM`.
  - Envio com a lib `googleapis` (`gmail.users.messages.send`, mensagem MIME em base64url).
- **Plano B: Brevo** (gratuito, 300 e-mails/dia, API HTTPS). Basta verificar o mesmo Gmail como remetente, sem domínio próprio. Como o e-mail sai de servidores da Brevo com remetente `@gmail.com`, ele tem mais chance de cair no spam.
- `srv/lib/mailer.js` com interface única (`send({ to, subject, html })`) e implementação escolhida por `MAIL_PROVIDER=gmail|brevo|console` (`console` em desenvolvimento, só loga).
- Templates: convite, redefinição de senha, novo evento (pedido de confirmação), lembrete de confirmação, cobrança gerada, pagamento aprovado/rejeitado, votação aberta.

### 3.4 Notificações
Sem SAP Launchpad, não existe o Notification Center do Fiori. Proposta em camadas:
1. **Notificações no app** (entidade `Notifications`) com contador no header do ToolPage (`sap.m.Button` com badge) e lista no menu.
2. **E-mail** para eventos importantes (novo jogo, cobrança, aprovação).
3. **(Fase 2) Web Push** com os apps instaláveis como PWA (service worker + VAPID, lib `web-push`).
4. Botão "Compartilhar no WhatsApp" com texto pronto (deep link `wa.me`), sem integração paga.

- **Como ficou (#23):**
  - **`notify()`:** todo aviso passa por `notify(jogadores, tipo, { title, text, link, vars })` em `srv/lib/notify.js`. A regra do tipo (`NotificationRules`, uma linha por tipo, chave = tipo) decide entre o sino do app (`Notifications`, agora com `type`), o e-mail, ou os dois.
  - **Fila de e-mails:** o e-mail entra na fila `EmailOutbox` dentro da transação da ação e só sai depois que ela grava: a ação não espera o provedor, e se ela falhar ninguém recebe aviso falso. A fila é esvaziada ao fim da ação, por um timer de 5 min e, depois, pelo job da #36.
  - **Horário silencioso:** dentro dele (`quietHoursStart`/`quietHoursEnd`, no fuso do grupo, podendo virar a meia-noite), o e-mail espera o fim; o aviso no app sai na hora.
  - **Falha no envio:** tenta de novo (até 5 vezes, com intervalo crescente). Os enviados ficam 30 dias na fila e saem.
  - **Quem recebe e-mail:** só jogador ativo.
  - **Convite e redefinição de senha:** não passam pela fila nem pela matriz. Saem na hora, porque o link tem token e prazo, mas usam os modelos editáveis.
  - **Modelos (`EmailTemplates`, chave = tipo):** o corpo é texto simples, com parágrafos separados por linha em branco e as variáveis `{{nome}}`, `{{grupo}}`, `{{titulo}}`, `{{data}}`, `{{local}}`, `{{prazo}}`, `{{valor}}`, `{{motivo}}`, `{{quem}}`, `{{validade}}` e `{{link}}`, e não HTML. O layout (cores, botão) é do app. Variável desconhecida é recusada ao salvar. Parágrafo cujas variáveis vieram vazias some (ex.: "Motivo: {{motivo}}" sem motivo).
  - **Padrões:** o seed cria 10 regras e 12 modelos, sem sobrescrever o que o admin mudou. Tudo vai para o app; e-mail para novo jogo, cobrança, pagamento aprovado e rejeitado (a rejeição pede ação do jogador). O tipo `CONFIRMATION_REMINDER` já tem regra e modelo; quem o dispara é o job da #36.
  - **Admin:** Configurações → **Notificações** tem a matriz editável na tabela e os modelos, com **Enviar teste para mim** e **Restaurar padrão**. Toda mudança vai para a auditoria.
  - **Jogador:** o sino no cabeçalho mostra as não lidas (`$count`), atualizado a cada troca de tela e a cada minuto. A tela Notificações tem **Marcar como lida**, **Marcar todas**, e tocar na linha marca como lida e abre o link.

### 3.5 PIX
- O admin cadastra chaves PIX (`PixKeys`) e escolhe qual chave usar para **mensalidade** (configuração geral) e para **cada churrasco** (no evento).
- Para cada cobrança, o backend gera o **BR Code estático "copia e cola"** (padrão EMV do Banco Central: chave, valor, nome do recebedor, cidade, txid e CRC16) em `srv/lib/pix.js`, e uma imagem de **QR Code** (lib `qrcode`) exposta por endpoint `GET /pix/qrcode/:chargeId.png`.
  - O código é gerado uma vez (`chargePix` ao criar a cobrança, ou no primeiro pedido do QR) e **gravado** em `Charges.txid`, `pixCopyPaste` e `qrCodeUrl`: mudar depois a chave, o nome ou a cidade não altera um PIX já enviado (mesma regra de "sem efeito retroativo" da seção 7.0).
  - Nome e cidade vão sem acento, em maiúsculas e só com letras, números e espaço. A chave vai no formato do DICT (CPF/CNPJ só números, telefone `+55…`, e-mail e aleatória em minúsculas). `txid` = `FT` + 23 caracteres do ID da cobrança.
  - O QR só é servido ao dono da cobrança ou a um admin (outros recebem 404) e só enquanto ela pode ser paga (`PENDING`, `REPORTED`, `REJECTED`).
- Fluxo: jogador paga no app do banco → anexa o **comprovante** → status `INFORMADO` → admin aprova/rejeita.
- **Fase 2 (opcional):** integrar um PSP com PIX dinâmico e webhook (ex.: Mercado Pago, Efí, Asaas) para baixa automática, eliminando a aprovação manual.

### 3.6 Jobs agendados
O Web Service gratuito do Render dorme após 15 min sem tráfego e leva cerca de 1 min para acordar, então `node-cron` interno não é confiável. Proposta: **GitHub Actions com `schedule` de hora em hora** chamando `POST /jobs/tick` com header `X-Job-Secret` (gratuito). O backend decide quais jobs executar conforme os horários e switches da Central de Configurações (seção 7.0). Alternativa paga: Render Cron Job.

**Manter acordado (keep-alive):** um ping em `GET /health` a cada 14 min (cron-job.org ou UptimeRobot, gratuitos) evita a espera de ~1 min na hora de confirmar presença. Um serviço sempre ligado consome ~744 h/mês, dentro das 750 h gratuitas do workspace, **desde que seja o único serviço gratuito**. Se preferir economizar horas, ping só das 07h às 24h.

| Job | Quando roda (configurável) | O que faz |
|---|---|---|
| `gerarAgenda` | Diário | Cria/publica os próximos jogos (e churrascos) conforme a recorrência configurada |
| `gerarMensalidades` | Dia configurado do mês | Cria cobranças `MENSALIDADE` para mensalistas ativos. Idempotente: quem já tem cobrança da competência, em qualquer status, não ganha outra (cancelar = dispensar do mês). Mesma função da action do admin `generateMonthlyFees(referenceMonth)` (#18) |
| `lembretesVencimento` | Diário, respeitando dias antes/depois e horário silencioso | Avisa cobranças vencendo / vencidas |
| `lembreteConfirmacao` | X horas antes do prazo | Lembra quem não respondeu ao jogo de terça |
| `fecharConfirmacoes` | No prazo do evento | Fecha lista, promove lista de espera (jogadores do grupo primeiro, depois convidados) e gera as cobranças dos convidados promovidos |
| `abrirVotacao` / `encerrarVotacao` | X horas após o jogo / fim da janela | Controla a janela de votação e recalcula ratings |
| `encerrarEventosSociais` | Dia seguinte ao evento | Marca o churrasco como realizado |
| `aplicarRegrasInadimplencia` | Diário (só se o bloqueio ou a multa estiverem ligados) | Marca bloqueios e gera multas conforme os parâmetros |
| `limparComprovantes` | Mensal | Apaga comprovantes além da retenção configurada |
| `avisarExpiracaoBanco` | Dias 20, 23 e 25 de vida do banco | Avisa os admins (seção 9.5) |

**Como ficou (#36): jobs**
- **Uma chamada só:** `.github/workflows/jobs.yml` chama `POST /jobs/tick` de hora em hora (no minuto 7, porque o minuto 0 é o mais disputado do GitHub), com `X-Job-Secret` comparado em tempo constante. Sem o segredo, 401. A resposta traz só os nomes dos jobs, porque o log do workflow é público; o erro completo fica no log do Render e em `JobRuns`.
- **Não duplica:** jobs diários e mensais guardam em `JobRuns` o dia ou mês já feito; os de evento têm a marca no próprio evento (`reminderSentAt`, `deadlineHandledAt`, `votingOpenUntil`, `votingClosedAt`). Mudar o prazo para o futuro libera de novo o lembrete e o fechamento.
- **Falha isolada:** cada job (e cada evento) tem a própria transação. Um erro não para os outros, mas a resposta vira 500 e o workflow fica vermelho.
- **Horário silencioso:** os jobs diários esperam o primeiro tick depois dele. Nos de evento, só o e-mail espera.
- **gerarAgenda:** cria `weeksAhead` jogos a partir do próximo dia padrão. Pula a data que já tem jogo, **inclusive cancelado** (cancelar é dizer que não tem jogo), e a que já passou do prazo de confirmação. Se o jogo for **excluído**, ele é criado de novo: para não ter jogo numa semana, cancele.
- **gerarMensalidades:** não gera sem valor definido nem quando o vencimento do mês já passou (a cobrança nasceria vencida); nesse caso o admin gera pela tela. Se o dia de gerar é depois do dia de vencer, a mensalidade é a do mês seguinte.
- **lembretesVencimento:** um aviso por jogador, somando as cobranças. Cobrança já informada (esperando aprovação) não é lembrada.
- **fecharConfirmacoes:** no prazo, a fila ocupa as vagas. A lista só **fecha** se "permitir confirmar após o prazo" estiver desligado ou se o evento for rateio (para cobrar a parte de cada um).
- **abrirVotacao:** com votação desligada, menos de 2 jogadores confirmados ou jogo terminado há mais de 3 dias, o jogo só passa a realizado.
- `aplicarRegrasInadimplencia` virou `aplicarMultas` e `registrarFaltas` (#35); o bloqueio é calculado na hora, sem job.

---

## 4. Modelo de dados (CDS)

### 4.0 Valores fixos nos campos (enum) e carga inicial (sem CSV)

**Decisão:** as opções de cada campo de status/tipo ficam **prefixadas na definição do campo** com `enum`, como os valores fixos de um domínio no ABAP. Não há tabela de valores nem arquivo CSV.

**Como funciona (validado no CAP com `@sap/cds` 10)**
- **Definição:** cada lista é um `type ... enum` (bloco abaixo), com o texto de exibição em `@title`. O campo usa o tipo: `status : PlayerStatus default 'CONVIDADO' @assert.range;`. No banco é uma coluna texto comum (`status`).
- **Validação automática:** com `@assert.range`, o CAP recusa valores fora da lista (erro `ASSERT_ENUM`, informando os valores permitidos).
- **Dropdown nos smart controls:** o SmartField precisa de uma lista de valores OData. Cada serviço expõe uma entidade genérica **`FixedValues`** (`@cds.persistence.skip`, somente leitura), cujo handler lê os enums do próprio modelo (`cds.model`). Não existe tabela física. No campo:
  ```cds
  annotate AdminService.Players with {
    status @Common: { Text: status_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
      ValueList: { CollectionPath: 'FixedValues', Parameters: [
        { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'PlayerStatus' },
        { $Type: 'Common.ValueListParameterInOut',    LocalDataProperty: status, ValueListProperty: 'code' },
        { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' } ] } };
  };
  ```
- **Texto na tela:** a projeção do serviço declara `virtual null as status_text : String(60)`, e um handler genérico `after READ` preenche `<campo>_text` com o `@title` do enum. A tela mostra "Confirmado" em vez de `CONFIRMADO`.
- **Código reutilizável:** `srv/lib/fixed-values.js` concentra os dois handlers (lista de valores e textos). Cada serviço só registra o helper.
- **Mudar as opções** (incluir um status, trocar um texto) é alteração de código, com PR e deploy. Faz sentido porque a lógica depende desses códigos. O que precisa ser mutável pelo admin continua em tabelas próprias: tipos de evento, faixas de preço, chaves PIX e configurações.

**Carga inicial sem CSV**
- **Configurações (`Settings`):** os padrões da seção 7.0 ficam como `default` **no próprio campo** (ex.: `vagasLinhaPadrao : Integer default 14;`). O seed só cria a linha `ID = 1`, e o banco preenche o resto.
- **Dados iniciais de negócio** (tipos de evento padrão, regras de notificação, modelos de e-mail): `srv/lib/seed.js`, em `cds.on('served')`. É idempotente: insere só o que falta e nunca sobrescreve alterações do admin.
- **Dados de exemplo para desenvolvimento:** `npm run seed:demo` (`scripts/seed-demo.js`), via CQL, bloqueado com `NODE_ENV=production`.

Namespace `futebol`. Todas as entidades usam `cuid` e `managed` (`createdAt`, `createdBy`, `modifiedAt`, `modifiedBy`).

```cds
namespace futebol;
using { cuid, managed } from '@sap/cds/common';

// ---------- Valores fixos (enum no próprio campo, sem tabela e sem CSV) ----------
// Como os valores fixos de um domínio no ABAP: as opções ficam na definição do tipo.
// @title = texto exibido. Validação automática com @assert.range no campo.

type PlayerStatus : String(10) enum {
  @title: 'Convidado' CONVIDADO; @title: 'Ativo' ATIVO; @title: 'Inativo' INATIVO;
};
type PlayerType : String(10) enum {
  @title: 'Mensalista' MENSALISTA; @title: 'Avulso' AVULSO;
};
type Position : String(10) enum {
  @title: 'Goleiro' GOLEIRO; @title: 'Linha' LINHA;
};
type FieldRole : String(10) enum {
  @title: 'Defesa' DEFESA; @title: 'Meio' MEIO; @title: 'Ataque' ATAQUE;
};
type DrawMode : String(15) enum {
  @title: 'Equilibrado' EQUILIBRADO; @title: 'Aleatório' ALEATORIO;
  @title: 'Ordem de chegada' ORDEM_CHEGADA; @title: 'Capitães' CAPITAES;
};
type GoalStatus : String(10) enum {
  @title: 'Válido' VALIDO; @title: 'Pendente' PENDENTE; @title: 'Contestado' CONTESTADO; @title: 'Rejeitado' REJEITADO;
};
type EventCategory : String(10) enum {
  @title: 'Jogo' JOGO; @title: 'Social' SOCIAL;
};
type ChargeMode : String(12) enum {
  @title: 'Por pessoa' POR_PESSOA; @title: 'Rateio' RATEIO; @title: 'Gratuito' GRATUITO;
};
type EventStatus : String(10) enum {
  @title: 'Rascunho' RASCUNHO; @title: 'Aberto' ABERTO; @title: 'Fechado' FECHADO;
  @title: 'Realizado' REALIZADO; @title: 'Cancelado' CANCELADO;
};
type AttendanceStatus : String(10) enum {
  @title: 'Pendente' PENDENTE; @title: 'Confirmado' CONFIRMADO; @title: 'Recusado' RECUSADO; @title: 'Lista de espera' ESPERA;
};
type ChargeType : String(12) enum {
  @title: 'Mensalidade' MENSALIDADE; @title: 'Diária' DIARIA; @title: 'Evento' EVENTO; @title: 'Outro' OUTRO;
};
type ChargeStatus : String(10) enum {
  @title: 'Pendente' PENDENTE; @title: 'Em análise' INFORMADO; @title: 'Aprovado' APROVADO;
  @title: 'Rejeitado' REJEITADO; @title: 'Cancelado' CANCELADO;
};
type PixKeyType : String(10) enum {
  @title: 'CPF' CPF; @title: 'CNPJ' CNPJ; @title: 'E-mail' EMAIL; @title: 'Telefone' TELEFONE; @title: 'Aleatória' ALEATORIA;
};
// Uso nos campos (vale para todos):  status : PlayerStatus default 'CONVIDADO' @assert.range;
// Onde o modelo abaixo diz "Association to PlayerStatus", leia "PlayerStatus @assert.range" (coluna simples, ex.: status).

// ---------- Jogadores ----------
entity Players : cuid, managed {
  nomeCompleto       : String(120) not null;
  apelido            : String(40);
  email              : String(120) not null;   // unique
  cpf                : String(11)  not null;   // unique, validado (dígitos verificadores)
  dataNascimento     : Date        not null;
  telefone           : String(20);
  foto               : LargeBinary @Core.MediaType: fotoMimeType;
  fotoMimeType       : String @Core.IsMediaType;
  posicao            : Association to Positions;
  posicaoLinha       : Association to FieldRoles;   // preferida: defesa, meio, ataque (opcional)
  notaInicial        : Decimal(3,2);                 // força inicial do novato, definida pelo admin
  tipo               : Association to PlayerTypes default 'MENSALISTA';
  status             : Association to PlayerStatus default 'CONVIDADO';
  isAdmin            : Boolean default false;
  senhaHash          : String(100) @Core.Computed;   // nunca exposto
  mustChangePassword : Boolean default false;
  tentativasLogin    : Integer default 0;
  bloqueadoAte       : Timestamp;
  aceiteLgpdEm       : Timestamp;
  rating             : Decimal(3,2) @Core.Computed;  // média calculada (seção 5.4)
  faltas             : Integer @Core.Computed;       // usado só se registrarFaltas = true
  suspensoAte        : Date;                         // usado só se suspenderPorFaltas = true
  termosVersaoAceita : Integer;
  totalJogos         : Integer      @Core.Computed;
  attendances        : Association to many Attendances on attendances.player = $self;
  charges            : Association to many Charges     on charges.player     = $self;
}

entity Invitations : cuid, managed {
  player     : Association to Players;
  tokenHash  : String(100);
  expiraEm   : Timestamp;
  aceitoEm   : Timestamp;
}

entity PasswordResets : cuid {
  player    : Association to Players;
  tokenHash : String(100);
  expiraEm  : Timestamp;
  usadoEm   : Timestamp;
}

// ---------- Configuração ----------
entity PixKeys : cuid, managed {
  descricao     : String(60);
  tipoChave     : Association to PixKeyTypes;
  chave         : String(77);
  nomeRecebedor : String(25);   // limite do BR Code
  cidade        : String(15);   // limite do BR Code
  ativo         : Boolean default true;
}

@cds.singleton   // uma única linha; campos agrupados por @UI.FieldGroup (ver seção 7.0)
entity Settings : managed {
  key ID : Integer default 1;
  // Geral
  nomeGrupo : String(60); logo : LargeBinary @Core.MediaType: logoMimeType; logoMimeType : String @Core.IsMediaType;
  corDestaque : String(7); diaSemanaPadrao : Integer; horaPadrao : Time; duracaoMin : Integer; localPadrao : String(120);
  // Agenda automática
  agendaAutomatica : Boolean; semanasAFrente : Integer; publicarAutomatico : Boolean; churrascoComJogo : Boolean;
  // Presença
  vagasLinhaPadrao : Integer; vagasGoleiroPadrao : Integer; prazoConfirmacaoHoras : Integer;
  permitirConfirmarAposPrazo : Boolean; listaEsperaAutomatica : Boolean; permitirDesistirAposPrazo : Boolean;
  permitirSoChurrasco : Boolean; sugerirChurrasco : Boolean;
  // Convidados
  convidadosJogo : Boolean; convidadosChurrasco : Boolean; maxConvidadosPorJogador : Integer;
  convidadosSoAposPrazo : Boolean; valorDiariaConvidado : Decimal(9,2); valorChurrascoConvidado : Decimal(9,2);
  cobrancaNoAnfitriao : Boolean;
  // Financeiro
  valorMensalidade : Decimal(9,2); valorDiariaAvulso : Decimal(9,2); valorChurrascoPadrao : Decimal(9,2);
  diaVencimento : Integer; gerarMensalidadesAuto : Boolean; diaGerarMensalidade : Integer; prazoPagamentoDias : Integer;
  pixMensalidade : Association to PixKeys; pixDiaria : Association to PixKeys; pixChurrascoPadrao : Association to PixKeys;
  exigirComprovante : Boolean; retencaoComprovantesMeses : Integer;
  // Inadimplência (bloqueio/multa desligados por padrão)
  lembretesVencimento : Boolean; lembrarDiasAntes : Integer; lembrarCadaDiasDepois : Integer;
  bloquearInadimplente : Boolean; toleranciaBloqueioDias : Integer; valorMinimoBloqueio : Decimal(9,2);
  bloquearChurrasco : Boolean; bloquearVotacao : Boolean;
  multaAtraso : Boolean; multaAtrasoTipo : String(1) /* P=% V=valor */; multaAtrasoValor : Decimal(9,2);
  mostrarPendenciasGrupo : Boolean;
  // Faltas
  registrarFaltas : Boolean; prazoDesistenciaSemFaltaHoras : Integer; multaFalta : Boolean; valorMultaFalta : Decimal(9,2);
  suspenderPorFaltas : Boolean; faltasParaSuspender : Integer; jogosSuspensao : Integer;
  // Votação
  votacaoHabilitada : Boolean; abrirVotacaoHorasApos : Integer; janelaVotacaoHoras : Integer; votosAnonimos : Boolean;
  craqueHabilitado : Boolean; minJogosRating : Integer; metodoRating : String(10) /* MEDIA_MEDIAS, SIMPLES, ULTIMOS */;
  ultimosNJogos : Integer; ratingVisibilidade : String(10) /* TODOS, PROPRIO */;
  // Dia do jogo / sorteio de times
  quemSorteia : String(12) /* ADMIN, ORGANIZADOR, CONFIRMADOS */; checkinProprio : Boolean;
  checkinMinAntes : Integer; checkinMinDepois : Integer;
  modoSorteio : Association to DrawModes; jogadoresLinhaPorTime : Integer; goleiroPorTime : Integer;
  numTimesAutomatico : Boolean; numTimesFixo : Integer; sobraJogadores : String(12) /* TIME_ESPERA, DISTRIBUIR */;
  semGoleiro : String(12) /* RODIZIO, SEM_GOLEIRO */; coresColetes : String(200);
  ratingPadraoNovato : Decimal(3,2); ultimosNJogosForca : Integer; pesoEstatisticas : Decimal(3,2);
  equilibrarPosicoes : Boolean; evitarRepetirDuplas : Boolean; jogosMemoriaDuplas : Integer;
  solucoesSorteio : Integer; toleranciaSorteioPct : Decimal(5,2); atrasadoVaiPara : String(12) /* ESPERA, MAIS_FRACO */;
  // Artilharia e assistências
  estatisticasHabilitadas : Boolean; quemLancaGols : String(12) /* PROPRIO, PARTICIPANTES, ORGANIZADOR */;
  validacaoGols : String(12) /* AUTOMATICA, COLEGA, ADMIN */; horasContestacao : Integer; maxGolsPorJogo : Integer;
  registrarGolContra : Boolean; registrarPartidas : Boolean; inicioTemporada : Date; desempateRanking : String(30);
  // Notificações
  horasLembreteConfirmacao : Integer; silencioInicio : Time; silencioFim : Time;
  // Segurança
  maxTentativasLogin : Integer; minutosBloqueioLogin : Integer; diasValidadeConvite : Integer;
  minutosValidadeReset : Integer; diasSessao : Integer; tamanhoMinSenha : Integer;
  // Privacidade
  termosTexto : LargeString; termosVersao : Integer; exigirNovoAceite : Boolean;
  // Infra (somente leitura na tela)
  dbCriadoEm : Date;
}
// Os padrões da seção 7.0 vão como `default` em cada campo; o seed só cria a linha ID = 1 (seção 4.0).

entity NotificationRules : cuid {   // matriz tipo de aviso x canal
  tipo   : String(30);   // NOVO_EVENTO, LEMBRETE_CONFIRMACAO, COBRANCA, PAGAMENTO_APROVADO, VOTACAO_ABERTA, PROMOVIDO_ESPERA...
  inApp  : Boolean default true;
  email  : Boolean default false;
}

entity EmailTemplates : cuid, managed {
  tipo    : String(30);
  assunto : String(150);
  corpo   : LargeString;   // HTML com variáveis {{nome}}, {{data}}, {{valor}}, {{link}}
}

// ---------- Eventos ----------
// Tipos de evento cadastráveis pelo admin (seção 7.0.1)
entity EventTypes : cuid, managed {
  nome                   : String(60) not null;   // "Jogo de terça", "Churrasco", "Confraternização de fim de ano"
  categoria              : Association to EventCategories not null; // JOGO tem vagas linha/goleiro e votação
  icone                  : String(40);            // sap-icon://...
  cor                    : String(7);
  modoCobrancaPadrao     : Association to ChargeModes default 'POR_PESSOA';
  pixPadrao              : Association to PixKeys;
  permiteConvidados      : Boolean default true;
  maxConvidadosPadrao    : Integer;
  controlaVagas          : Boolean default false;
  vagasPadrao            : Integer;
  prazoConfirmacaoHoras  : Integer;
  prazoPagamentoDias     : Integer;
  ativo                  : Boolean default true;
  precosPadrao           : Composition of many EventTypePrices on precosPadrao.tipo = $self;
}
entity EventTypePrices : cuid {        // faixas padrão do tipo
  tipo      : Association to EventTypes;
  descricao : String(40);              // Jogador, Convidado, Criança até 12...
  valor     : Decimal(9,2);
  paraConvidado : Boolean default false;
  ordem     : Integer;
}

entity Events : cuid, managed {
  tipo              : Association to EventTypes not null;
  titulo            : String(80);
  descricao         : String(1000);
  capa              : LargeBinary @Core.MediaType: capaMimeType;
  capaMimeType      : String @Core.IsMediaType;
  data              : Date not null;
  horaInicio        : Time;
  horaFim           : Time;
  local             : String(120);
  status            : Association to EventStatus default 'RASCUNHO';
  vagasLinha        : Integer;
  vagasGoleiro      : Integer;
  prazoConfirmacao  : Timestamp;
  vagas             : Integer;                 // eventos sociais com limite (opcional)
  modoCobranca      : Association to ChargeModes;   // copiado do tipo, editável
  custoTotal        : Decimal(9,2);            // usado no RATEIO
  valorRateio       : Decimal(9,2) @Core.Computed;  // calculado ao fechar a lista
  pixKey            : Association to PixKeys;  // chave do evento (copiada do tipo)
  prazoPagamento    : Date;
  maxConvidados     : Integer;
  publico           : String(12) default 'TODOS';   // TODOS, MENSALISTAS, SELECIONADOS
  organizador       : Association to Players;  // organizador do dia (check-in e sorteio)
  timesPublicados   : Boolean default false;
  jogo              : Association to Events;   // vínculo opcional com o jogo do dia
  eventosVinculados : Association to many Events on eventosVinculados.jogo = $self;
  precos            : Composition of many EventPrices on precos.event = $self;
  votacaoAbertaAte  : Timestamp;
  placar            : String(20);
  observacoes       : String(500);
  attendances       : Composition of many Attendances on attendances.event = $self;
  charges           : Association to many Charges on charges.event = $self;
  votes             : Association to many Votes   on votes.event   = $self;
}

entity Attendances : cuid, managed {
  event        : Association to Events not null;
  player       : Association to Players;          // jogador cadastrado (nulo se for convidado)
  guest        : Association to Guests;           // convidado (nulo se for jogador)
  status       : Association to AttendanceStatus default 'PENDENTE';
  posicao      : Association to Positions;        // goleiro/linha (para vagas)
  posicaoFila  : Integer;          // lista de espera
  respondidoEm : Timestamp;
  presente     : Boolean;          // check-in no dia (opcional, só estatística)
  ordemChegada : Integer;          // check-in no dia
  checkinEm    : Timestamp;
  team         : Association to Teams;   // time do sorteio publicado
  goleiroRodizio : Boolean default false;
  // gols/assistências: calculados a partir de Goals (view PlayerStats)
}
// unique (event, player) e (event, guest); exatamente um de player/guest preenchido
// + priceTier : Association to EventPrices  (faixa escolhida: Jogador, Convidado, Criança...)

entity EventPrices : cuid {           // faixas de preço do evento (copiadas do tipo, editáveis)
  event     : Association to Events;
  descricao : String(40);
  valor     : Decimal(9,2);
  paraConvidado : Boolean default false;
  ordem     : Integer;
}

// ---------- Convidados ----------
entity Guests : cuid, managed {
  nome          : String(120) not null;
  telefone      : String(20);
  convidadoPor  : Association to Players not null; // responsável pela cobrança
  posicao       : Association to Positions;
}

// ---------- Dia do jogo: sorteio ----------
entity Teams : cuid {
  event      : Association to Events;
  numero     : Integer;            // 1, 2, 3 (3 = time de espera, se houver)
  nome       : String(30);         // "Time Laranja"
  cor        : String(20);         // cor do colete
  forcaTotal : Decimal(6,2);
  forcaMedia : Decimal(4,2);
  espera     : Boolean default false;
  members    : Association to many Attendances on members.team = $self;
}

entity DrawLogs : cuid, managed {
  event          : Association to Events;
  numeroSorteio  : Integer;        // 1º, 2º... (resorteios ficam visíveis)
  modo           : Association to DrawModes;
  seed           : String(32);
  parametros     : LargeString;    // JSON com a configuração usada
  resultado      : LargeString;    // JSON com times e forças
  equilibrioPct  : Decimal(5,2);
  publicado      : Boolean default false;
}

entity DrawConstraints : cuid, managed {  // restrições opcionais do sorteio
  playerA  : Association to Players;
  playerB  : Association to Players;
  tipo     : String(10);           // JUNTOS, SEPARADOS
  ativo    : Boolean default true;
}

entity Matches : cuid, managed {          // opcional: partidas da noite
  event    : Association to Events;
  numero   : Integer;
  timeA    : Association to Teams;
  timeB    : Association to Teams;
  golsA    : Integer;
  golsB    : Integer;
}

// ---------- Artilharia e assistências ----------
entity Goals : cuid, managed {
  event         : Association to Events not null;
  match         : Association to Matches;        // opcional
  scorer        : Association to Attendances;    // jogador ou convidado que marcou (nulo se gol contra)
  assistant     : Association to Attendances;    // quem deu a assistência (opcional)
  team          : Association to Teams;
  golContra     : Boolean default false;
  registradoPor : Association to Players;
  status        : Association to GoalStatus default 'VALIDO';
  contestadoPor : Association to Players;
  motivoContestacao : String(200);
}
// view PlayerStats: gols, assistências, G+A, jogos, média por jogo, por período/temporada

// ---------- Financeiro ----------
entity Charges : cuid, managed {
  player          : Association to Players not null;
  tipo            : Association to ChargeTypes not null;
  competencia     : String(7);       // AAAA-MM (mensalidade)
  event           : Association to Events; // churrasco / diária
  descricao       : String(120);
  valor           : Decimal(9,2) not null;
  vencimento      : Date;
  status          : Association to ChargeStatus default 'PENDENTE';
  pixKey          : Association to PixKeys;
  txid            : String(25);
  pixCopiaECola   : LargeString @Core.Computed;
  qrCodeUrl       : String @Core.Computed @UI.IsImageURL;
  comprovante     : LargeBinary @Core.MediaType: comprovanteMimeType;
  comprovanteMimeType : String @Core.IsMediaType;
  informadoEm     : Timestamp;
  aprovadoPor     : Association to Players;
  aprovadoEm      : Timestamp;
  motivoRejeicao  : String(200);
}

entity Expenses : cuid, managed {   // caixa do grupo (extra)
  data      : Date;
  descricao : String(120);
  categoria : String(30);   // QUADRA, BOLA, COLETES, CHURRASCO, OUTROS
  valor     : Decimal(9,2);
  event     : Association to Events;
  anexo     : LargeBinary @Core.MediaType: anexoMimeType;
  anexoMimeType : String @Core.IsMediaType;
}

// ---------- Votação ----------
entity Votes : cuid, managed {
  event      : Association to Events not null;
  voter      : Association to Players not null;
  votado     : Association to Players not null;
  nota       : Integer @assert.range: [1,5];
  craque     : Boolean default false; // "craque da partida" (1 por eleitor)
}
// unique (event, voter, votado); voter != votado

// ---------- Notificações / auditoria ----------
entity Notifications : cuid, managed {
  player : Association to Players;
  titulo : String(80);
  texto  : String(300);
  link   : String(200);   // rota interna do app (hash do router)
  lida   : Boolean default false;
}

entity AuditLog : cuid, managed {
  acao     : String(40);  // APROVAR_PAGAMENTO, RESET_SENHA, TORNAR_ADMIN...
  entidade : String(40);
  chave    : String(36);
  detalhe  : LargeString;
}
```

### 4.1 Views auxiliares
- `PlayerRatings`: média por jogador = **média das médias por partida** (cada jogo pesa igual, independentemente de quantos votaram).
- `LastMatch`: último evento `JOGO` com status `REALIZADO`.
- `Balance`: total arrecadado (cobranças aprovadas) − despesas = saldo do caixa.

---

## 5. Serviços CAP e regras de negócio

### 5.1 `AuthService` (anônimo) — `/odata/v2/auth`
| Operação | Regra |
|---|---|
| `action login(email, senha) returns { mustChangePassword, isAdmin }` | bcrypt.compare; até 5 tentativas → bloqueia 15 min; grava cookie JWT |
| `action logout()` | Limpa o cookie |
| `action esqueciSenha(email, cpf, dataNascimento)` | Se os 3 conferirem, gera token e envia link. Resposta **sempre** genérica |
| `action redefinirSenha(token, novaSenha)` | Token válido, não usado, não expirado. Política: mín. 8 caracteres |
| `action aceitarConvite(token, senha, aceiteLgpd)` | Ativa o jogador (`CONVIDADO → ATIVO`) |

### 5.2 `PlayerService` (`@requires: 'Player'`) — `/odata/v2/player`
| Entidade / ação | Detalhe |
|---|---|
| `Me` (projeção de `Players` filtrada por `$user`) | Somente leitura, exceto telefone, foto, apelido e posição (a posição, até 2 horas antes de cada jogo; seção 6.7). CPF mascarado (`***.456.789-**`) |
| `action alterarSenha(atual, nova)` | |
| `MyEvents` (projeção de `Attendances` + evento) | Próximos eventos e respostas |
| `action confirmar()` / `recusar()` (bound em `MyEvents`) | Respeita prazo e vagas; sem vaga → `ESPERA` com posição na fila. Recusar libera vaga e promove o 1º da fila (com notificação) |
| `action confirmar(priceTierId)` em evento `SOCIAL` (churrasco, fim de ano...) | Independente do jogo. `POR_PESSOA`: cria `Charge` tipo `EVENTO` com o valor da faixa e o PIX do evento e devolve a cobrança. `RATEIO`: só registra; as cobranças nascem no `fecharLista()`. `GRATUITO`: sem cobrança. Recusar antes do evento cancela a cobrança pendente |
| `action confirmar()` em `JOGO` por jogador **avulso** | Cria `Charge` tipo `DIARIA` (valor `Settings.valorDiariaAvulso`, PIX `pixDiaria`). Recusar antes do prazo cancela a cobrança. Detalhes (#18): a diária nasce só com a vaga garantida (na fila não; ao ser promovido, sim), usa a chave e o prazo de pagamento copiados para o evento, não é criada em jogo `GRATUITO` nem com a diária "a definir", e reconfirmar com uma diária ainda aberta não cria outra. Depois do prazo, desistir mantém a cobrança. A resposta traz `chargeId` e `chargeAmount` para o app oferecer o pagamento |
| `MyGuests` + `action adicionarConvidado(eventId, nome, telefone, posicao)` / `removerConvidado()` | Até `maxConvidadosPorJogador` por evento. Se `convidadosSoAposPrazo`, o convidado entra em `ESPERA` e só é promovido depois do prazo, se sobrar vaga (jogadores do grupo têm prioridade). Gera cobrança `DIARIA_CONVIDADO` ou `CHURRASCO_CONVIDADO` **no nome de quem convidou** quando a vaga é garantida |
| `MyCharges` | Cobranças do jogador, com `pixCopiaECola` e `qrCodeUrl` |
| `action informarPagamento(comprovante)` | `PENDENTE/REJEITADO → INFORMADO`; notifica admins |
| `BallotItems` (projeção da última partida para o eleitor) | Uma linha por jogador cadastrado que **confirmou** o jogo, menos o próprio (convidados ficam fora), com `nota` e `craque` editáveis enquanto a votação estiver aberta |
| `action cheguei()` (bound no jogo) | Check-in próprio dentro da janela configurada |
| `action sortearTimes()` / `trocarJogadores()` / `publicarTimes()` | Só para quem tem permissão de sortear (`quemSorteia`; organizador do dia) |
| `MyGoals` + `action lancarGol(eventId, assistenteId, golContra)` / `removerGol()` | Respeita `quemLancaGols`, janela, `maxGolsPorJogo` e `validacaoGols`; credita a assistência e notifica o assistente |
| `action contestarGol(goalId, motivo)` / `confirmarGol(goalId)` | Contestação até `horasContestacao`; confirmação por colega quando `validacaoGols = COLEGA` |
| `Rankings` (view `PlayerStats` com parâmetros de período) | Artilharia, assistências, G+A, craque, presença |
| `action enviarVotos()` | Valida que todos foram avaliados e grava os `Votes` de forma definitiva (depois disso, somente leitura) |
| `Notifications` | Do próprio jogador; `action marcarComoLida()` |

**Regras condicionadas à configuração (todas checadas no backend)**
- `confirmar()`: se `bloquearInadimplente` estiver ligado e o jogador tiver cobrança vencida há mais de `toleranciaBloqueioDias` e acima de `valorMinimoBloqueio`, a confirmação é recusada com a mensagem "Regularize suas pendências para confirmar" e um link para o Financeiro. O mesmo vale para churrasco/votação se `bloquearChurrasco`/`bloquearVotacao` estiverem ligados. Também é recusada se o jogador estiver com `suspensoAte` futuro (faltas).
- Prazo, vagas, lista de espera, convidados, só-churrasco e desistência seguem os switches do grupo **Presença/Convidados**.
- O app mostra antes do clique o motivo de um botão estar desabilitado (ex.: "Confirmação encerrada às 16h"), usando `PublicSettings` e campos calculados do evento.

- **Como ficou (#27): convidados**
  - **Levar convidado** (`PlayerService.addGuest`, regras em `srv/lib/guests.js`):
    - Só quem confirmou presença no evento leva convidado: a cobrança sai no nome dele.
    - Limite: o `maxGuests` do evento (copiado da configuração ou do tipo ao criar; 0 = não aceita), contando os convidados confirmados ou na fila. Os switches `guestsInGames` / `guestsInBarbecue` valem na hora.
    - Vaga: as mesmas regras do **Vou** (prazo, vagas por posição, fila). Com `guestsOnlyAfterDeadline` ligado e o evento com vagas limitadas, o convidado entra na fila até o prazo, mesmo com vaga livre.
    - O mesmo convidado (`Guests`) vale para mais de um evento: no **Ambos** o app chama `addGuest` no jogo e, com o `guestId` devolvido, no evento social vinculado.
  - **Fila:** quando abre vaga, sobe primeiro o jogador do grupo e depois o convidado. Antes do prazo (com a regra ligada), o convidado não sobe. **Fechar lista** preenche as vagas que sobraram com a fila (grupo primeiro, depois convidados) antes de ratear; o job `fecharConfirmacoes` da #36 vai chamar a mesma função (`fillSpots`).
  - **Cobrança no nome de quem convidou**, só quando a vaga é garantida:
    - Jogo: diária do convidado (`guestGameFee`; vazia = a do avulso), uma cobrança `PER_GAME` por convidado, ligada à presença dele (`Charges.attendance`). Tirar o convidado até o prazo cancela; depois do prazo, fica (como a diária do avulso).
    - Evento social por pessoa: a faixa de convidado escolhida entra na conta do anfitrião (`syncCharges`, #26). Sem escolha, vale a primeira faixa de convidado.
    - Rateio: o convidado divide o custo ao fechar a lista.
    - `chargeHost` desligado: o convidado não é cobrado e, no rateio, não entra na divisão.
  - **Tirar convidado** (`MyGuests.removeGuest`): segue a regra de desistência do evento. A vaga vai para a fila. Quando o anfitrião desiste, os convidados dele saem junto.
  - **Admin:** **Adicionar participante** (`Events.addParticipant`) com responsável pela cobrança ou **Sem cobrança** (`Guests.invitedBy` vazio). Não conta no limite por jogador nem espera o prazo: entra se há vaga, senão vai para a fila. Quem entra sem cobrança não divide o rateio. **Tirar convidado** fica na lista de presenças, que mostra "Fulano (convidado de Beltrano)". As duas ações vão para a auditoria.
  - **Quem vai** mostra o convidado com a coluna **Convidado de**. A votação continua só com jogadores cadastrados.
  - **Diálogo:** o "+ Levar convidado" usa `SimpleForm` com modelo JSON em vez de `SmartForm`, porque o convidado não é uma entidade editável do serviço: a gravação é a action. O `SegmentedButton` **Jogo / Churrasco / Ambos** só aparece quando o evento tem par vinculado, e a opção fica desabilitada (com o motivo) se o jogador não confirmou o outro evento.

**Regras de votação**
- Só vota e só é votado jogador cadastrado com `Attendance.status = CONFIRMADO` no jogo. Convidados não votam nem são votados.
- Janela: de `abrirVotacao` até `votacaoAbertaAte` (`janelaVotacaoHoras`, padrão 48h). Anonimato, craque, mínimo de jogos e método de cálculo vêm da configuração.
- Notas de 1 a 5, sem autovoto, um único "craque" por eleitor, votos **anônimos** (o admin vê só agregados).
- Ao encerrar: recalcula `Players.rating` e `totalJogos`. Jogador com menos de 3 jogos avaliados mostra "Em avaliação".

### 5.3 `AdminService` (`@requires: 'Admin'`) — `/odata/v2/admin`
| Entidade | Ações |
|---|---|
| `Players` | `convidar()`, `reenviarConvite()`, `redefinirSenha()` (gera senha temporária + `mustChangePassword` ou link), `tornarAdmin()`, `removerAdmin()` (bloqueia remover o último admin), `inativar()`, `reativar()` |
| `Events` (composição de `Attendances`) | `publicar()` (RASCUNHO → ABERTO, cria `Attendances` PENDENTE para todos os ativos e notifica), `criarEventoVinculado(tipoId)` (ex.: churrasco do dia), `duplicar()`, `fecharLista()` (no rateio: calcula `valorRateio` e gera as cobranças), `designarOrganizador(playerId)`, `checkin(attendanceId)`, `sortearTimes()` (gera `DrawLogs` + `Teams`, ainda não publicado), `trocarJogadores(a, b)`, `publicarTimes()`, `adicionarAtrasado(attendanceId)`, `registrarPartida()`, `corrigirGol()`, `encerrarTemporada()`, `abrirVotacao()`, `encerrarVotacao()`, `cancelar()` (notifica e cancela cobranças) |
| `Guests` | Admin também pode incluir convidados/avulsos diretamente no evento (`adicionarParticipante`), escolhendo o responsável pela cobrança ou marcando "sem cobrança" |
| `Charges` | `aprovar()`, `rejeitar(motivo)`, `cancelar()`, `gerarCobrancaAvulsa()`; ações em massa pela SmartTable (seleção múltipla) |
| `PixKeys`, `Settings` | CRUD / singleton |
| `Expenses` | CRUD (caixa) |
| `Dashboard*` | Views analíticas (inadimplência, presença, saldo) |

Toda ação de admin grava em `AuditLog`.

### 5.4 Cálculo do rating
```
notaPartida(j, e) = média das notas recebidas por j no evento e
rating(j)         = média de notaPartida(j, e) para todos os eventos e com votação encerrada
```
Exibido com 1 casa decimal e em estrelas (0–5).

---

## 6. App do Jogador (`app/player` — UI5 freestyle)

### 6.0 Padrões comuns aos dois apps
- **Modelo:** `ODataModel` V2 padrão no manifest, apontando para `/odata/v2/player` (ou `/odata/v2/admin`), com `defaultBindingMode: TwoWay`, `useBatch: true` e grupo deferido `changes` para edições.
- **Padrão de lista:** `SmartFilterBar` + `SmartTable` (`tableType="ResponsiveTable"`, `useVariantManagement`, `useExportToExcel`, `persistencyKey`) ligados pelo atributo `smartFilterId`. Colunas vêm de `@UI.LineItem`, filtros de `@UI.SelectionFields`, value helps de `@Common.ValueList`.
- **Padrão de detalhe:** `ObjectPageLayout` como container; cada seção tem um `SmartForm` (grupos vindos de `@UI.FieldGroup`, via `SmartForm` com `Group`/`GroupElement` + `SmartField`) ou uma `SmartTable` de itens.
- **Edição:** botão Editar/Salvar/Cancelar alterna `SmartForm.editable`; Salvar chama `oModel.submitChanges({ groupId: 'changes' })`; Cancelar chama `resetChanges()`.
- **Ações de negócio:** botões na toolbar da `SmartTable` (`customToolbar`) ou no header, que chamam `oModel.callFunction('/acao', { method: 'POST', urlParameters })`. As mensagens do backend (`sap-message`) aparecem num `MessagePopover` ligado ao `MessageManager`.
- **Status coloridos:** `SmartField` respeita `@UI.Criticality` / `@Common.Text` com `TextArrangement`.
- **Estrutura de código:** `BaseController` (getModel, navTo, callAction, tratamento de erro), `formatter.js`, `models.js`, `i18n_pt_BR.properties`.

### 6.0.1 Camada visual (identidade e componentes amigáveis)
**Tema e identidade**
- Tema **SAP Horizon** (`sap_horizon` claro / `sap_horizon_dark` escuro, seguindo a preferência do sistema via `sap-ui-theme=sap_horizon_auto` ou um switch no menu do avatar).
- Cor de destaque "verde gramado" (ex.: `#1B8A3A`) via **CSS custom properties** do Horizon (`--sapBrandColor`, `--sapButton_Emphasized_Background`) num `css/theme.css` em `app/common`, sem precisar do Theme Designer.
- **Visual "Gramado moderno" (#57):** o Horizon foi customizado só por variáveis CSS e poucas classes em `app/common/css/theme.css`, para ter cara de app esportivo:
  - cabeçalho escuro (`--ftNight`) com faixa verde-limão (`--ftLime`), igual em todos os grupos;
  - fonte **Barlow Condensed** (SIL OFL, `app/common/fonts/`, hospedada no app por causa do `font-src 'self'`) nos títulos, cabeçalhos de card e números grandes; o texto corrido segue na 72;
  - botões em pílula e cards, campos e diálogos mais arredondados (`--sap*_BorderCornerRadius`);
  - barras de progresso em limão; fundo levemente esverdeado no tema claro;
  - o azul-SAP de botões, abas, campos, seleção e menu vira a cor do grupo (`--ftAccent`; no escuro, um tom clareado, `--ftAccentLight`). O azul "informativo" (avisos) continua azul.
- Logo do grupo no `ToolHeader`, ícones `sap-icon://` consistentes (jogo = `soccer`, churrasco = `meal`, pagamento = `money-bills`, votação = `favorite`).
- **Mobile-first:** densidade *cozy* no celular; o `SideNavigation` vira menu recolhido (hambúrguer) em telas pequenas.

**Catálogo de componentes por uso**
| Situação | Componente | Por quê |
|---|---|---|
| Resumo/KPI (rating, pendências, saldo, confirmados) | `sap.f.Card` com `NumericHeader` ou `GenericTile` + `NumericContent` | Número grande, cor por status, clicável para navegar |
| Próximo evento | `sap.f.Card` "cartão do jogo" (data em destaque, local, contagem regressiva, botões grandes) | Ação principal da semana a um toque |
| Quem vai | `f.AvatarGroup` (iniciais/fotos) + "+N" | Visual tipo app de rede social |
| Vagas | `ProgressIndicator` (ex.: 12/16) ou `RadialMicroChart` | Lotação entendida de relance |
| Rating | `RatingIndicator` (só leitura no header, editável na votação) | Estrelas são universais |
| Status (confirmado, pago, pendente, espera) | `ObjectStatus` com `state` e ícone, ou `GenericTag` | Cores semânticas consistentes |
| Listas vazias / sem permissão / erro | `IllustratedMessage` ("Nenhum jogo marcado", "Tudo pago!") | Tela vazia vira mensagem amigável |
| Confirmar presença | `SegmentedButton` **Vou / Não vou** grande, ou dois `Button` `Accept`/`Reject` | Mais rápido que selecionar linha + botão na toolbar |
| PIX | `Image` (QR) + `Input` só leitura com botão **Copiar** + `MessageToast` "Código copiado" | Fluxo igual ao dos apps de banco |
| Comprovante | `upload.UploadSet` com prévia de imagem | Arrastar/fotografar pelo celular |
| Feedback de ações | `MessageToast` (sucesso), `MessageBox` (confirmações destrutivas), `MessagePopover` (erros do backend) | Padrão Fiori |
| Carregamento | `busyIndicatorDelay` + `sap.m.Skeleton`/placeholder nos cards | Sensação de rapidez no plano com cold start |

**Onde os smart controls continuam:** todas as telas de lista com filtro (Agenda completa, Financeiro, Notificações, todas as listas do admin) e todos os formulários de cadastro/edição (perfil, jogadores, eventos, configurações, PIX).

### 6.1 Rotas e views
| Rota | View | Acesso |
|---|---|---|
| `login` | `Login.view.xml` | público |
| `esqueci-senha` | `ForgotPassword.view.xml` | público |
| `redefinir/{token}` | `ResetPassword.view.xml` | público |
| `convite/{token}` | `AcceptInvite.view.xml` | público |
| `` (home) | `Home.view.xml` | logado |
| `agenda` / `agenda/{eventId}` | `Agenda.view.xml` / `EventDetail.view.xml` | logado |
| `votacao` | `Voting.view.xml` | logado |
| `jogo/{eventId}/dia` | `GameDay.view.xml` (check-in, sorteio, times; ações conforme permissão) | logado |
| `pos-jogo/{eventId}` | `PostGame.view.xml` (abas Votação · Meus gols) | logado |
| `rankings` | `Rankings.view.xml` | logado |
| `financeiro` / `financeiro/{chargeId}` | `Charges.view.xml` / `ChargeDetail.view.xml` | logado |
| `notificacoes` | `Notifications.view.xml` | logado |
| `perfil` | `Profile.view.xml` | logado |

`App.view.xml` contém o `tnt.ToolPage`. O header tem nome do grupo, sino de notificações com badge (contagem via `$count` em `Notifications?$filter=lida eq false`) e avatar com menu (Meu perfil, Alterar senha, Ir para Administração se admin, Sair). O `SideNavigation` tem: Início · Agenda e presença · **Dia do jogo** (aparece no dia) · Pós-jogo: votação e gols (badge se pendente) · **Rankings** · Financeiro (badge com pendências) · Notificações. Nas rotas públicas o ToolPage fica escondido.

### 6.2 Login / Esqueci a senha / Redefinir / Convite
As credenciais não são entidades persistidas, então essas views usam uma **entidade virtual** do `AuthService` (`AuthService.Credentials`, `@cds.persistence.skip`) anotada com labels e tipos. A view cria um contexto local com `oModel.createEntry('/Credentials')` (nunca submetido) e liga o `SmartForm` a ele. Assim os campos, labels e validações de tipo vêm do metadata, e o envio é feito pela action correspondente.

- **Visual das telas públicas:** card centralizado (`f.Card`) sobre fundo com imagem/gradiente de gramado, logo e nome do grupo no topo; no celular o card ocupa a tela inteira.
- **Login:** `SmartForm` com `SmartField` E-mail + `Input type=Password` com botão de mostrar/ocultar senha. Botões **Entrar** (`callFunction('/login')`) e **Esqueci a senha** (`navTo('esqueci-senha')`). Se `mustChangePassword`, abre o diálogo de troca de senha.
- **Esqueci a senha:** `SmartForm` com E-mail, CPF (`SmartField` com máscara via `@Common.EditFormat`/formatter) e Data de nascimento (`SmartField` do tipo `Date` renderiza `DatePicker`). Botão **Enviar** → `esqueciSenha`. Sempre mostra a mesma mensagem de sucesso.
- **Redefinir senha** e **Aceitar convite:** nova senha + confirmação; o convite também mostra o checkbox de aceite LGPD (`SmartField` Boolean).

### 6.3 Início (`Home.view.xml`)
Página `f.DynamicPage` com `f.GridContainer` de cards (layout responsivo: 1 coluna no celular, 3 no desktop), ligada a `/Me('<id>')`.
- **Header (cartão de perfil):** `f.Avatar` grande (foto ou iniciais), **nome completo**, apelido · posição, **CPF** mascarado em texto secundário e **RatingIndicator** (só leitura, meia estrela) com o valor "4,3" ao lado e "em N jogos". Se tiver menos de 3 jogos avaliados: `GenericTag` "Em avaliação".
- **Card "Próximo jogo"** (`f.Card`) — se o próximo evento for só churrasco, o mesmo card aparece com o tema do churrasco: data por extenso ("Terça, 18/11 · 20h"), local com link para mapa, contagem regressiva, `ProgressIndicator` de vagas, `AvatarGroup` dos confirmados e `SegmentedButton` **Vou / Não vou**. Se houver churrasco no dia, uma faixa no rodapé do card com o mesmo botão para o churrasco.
- **Cards de KPI** (`GenericTile` + `NumericContent`): **Pendências** (R$, vermelho se > 0, navega para Financeiro), **Presença** (% no ano), **Votação** (badge "Vote agora!" quando aberta).
- **Card "Minha evolução":** `SmartChart` de linha sobre `MyMatchRatings`.
  - **Como ficou (#46):** `MyMatchRatings` é uma projeção de `GameRatings` filtrada por `$user`: só votação encerrada, sem quantos votaram nem quem. Enquanto o jogador está em avaliação, vem vazia, como o rating: as notas por jogo revelariam a média que o app ainda esconde. As bibliotecas de gráfico só são baixadas se há nota. Escala fixa de 0 a 5 e a nota escrita em cada ponto, para funcionar com um jogo só. `ratingVisibility` continua sem efeito: ele é sobre ver o rating **dos outros**, e aqui cada um só vê o seu.
- **Card "Pendências financeiras":** `SmartTable` compacta (até 3 linhas) de `MyCharges` pendentes, com link "Ver todas".
  - **Como ficou (#47):** uma `List` no lugar da `SmartTable`, que é pesada para três linhas num card. Mostra cobranças `PENDING` e `REJECTED`, a que vence antes primeiro, com a vencida em vermelho. Em análise não entra na lista: o card diz que o pagamento está sendo conferido.
- Estado vazio: `IllustratedMessage` "Nenhum jogo marcado ainda".

### 6.4 Agenda e presença
- **`Agenda.view.xml`:** `SmartFilterBar` (tipo, período) + `SmartTable` de `MyEvents`. O `IconTabBar` com abas **Próximos** / **Histórico** aplica o filtro em `beforeRebindTable`. Colunas: data, tipo, local, minha resposta (criticality), vagas restantes. Botões na toolbar: **Confirmar**, **Recusar**, habilitados conforme a linha selecionada.
- **`EventDetail.view.xml`** (`ObjectPageLayout`):
  - Seção **Detalhes:** `SmartForm` só leitura (data, hora, local, prazo, vagas).
  - Header visual: data em destaque, `ObjectStatus` da minha resposta, `ProgressIndicator` de vagas e `SegmentedButton` **Vou / Não vou**.
  - Seção **Quem vai:** `AvatarGroup` dos confirmados (goleiros e linha separados) + `SmartTable` com a lista completa e a **Lista de espera** (posição na fila).
  - Seção **Churrasco do dia** (visível se houver churrasco vinculado): valor, minha resposta e botões **Vou ao churrasco** / **Não vou**, independentes da resposta do jogo.
  - Seção **Meus convidados:** lista com `Avatar` (iniciais), nome, status (`ObjectStatus`: confirmado/espera) e botão **+ Levar convidado**, que abre um `Dialog` com `SmartForm` (nome, telefone, posição) e um `SegmentedButton` **Jogo / Churrasco / Ambos**. O texto avisa as regras: "convidado entra na lista de espera e é confirmado após o prazo se houver vaga; a cobrança fica no seu nome".
  - Seção **Pagamento do churrasco** (visível depois de confirmar): card PIX igual ao da seção 6.6 (QR Code, copia e cola com botão **Copiar**, valor em destaque) + link para `financeiro/{chargeId}`.
  - Header: **Adicionar ao calendário** (`/ics/{eventId}.ics`) e **Compartilhar no WhatsApp**.
- **Fluxo jogo → churrasco:** ao confirmar o jogo, se houver churrasco no dia, o controller abre um `Dialog` "Bora pro churrasco? 🍖" com ilustração, valor por pessoa em destaque e quem já confirmou (`AvatarGroup`). **Sim** → `vouAoChurrasco` → a resposta traz a cobrança criada e o app navega direto para `financeiro/{chargeId}` para pagar. Isso cumpre "abrir a funcionalidade de pagamento do churrasco ao confirmar o futebol". **Não** é obrigatório: "Agora não" fecha o diálogo, e quem não joga pode confirmar só o churrasco direto no card ou na agenda.
- **Avulso:** ao confirmar o jogo, o app mostra o valor da diária e oferece ir direto ao pagamento, como no churrasco.

### 6.5 Votação (`Voting.view.xml`)
Pensada para ser rápida no celular, logo depois do jogo.
- **Header:** card da partida (data, placar, prazo com contagem regressiva) e `ProgressIndicator` "3 de 12 avaliados".
- **Lista de cartões** (`sap.m.List` com `CustomListItem` ou `f.GridList`, ligada a `BallotItems`): cada cartão tem `Avatar`, nome, posição, **RatingIndicator editável** (estrelas grandes, toque para avaliar) e um botão-ícone de troféu para marcar o **Craque da partida** (só um ativo por vez).
- **Enviar votos** fica habilitado quando todos estiverem avaliados. Usa o grupo deferido + `callFunction('/enviarVotos')`, depois mostra `IllustratedMessage` "Votos enviados! Resultado em 48h".
- Votação fechada ou já enviada: `IllustratedMessage` correspondente.
- Exceção consciente à regra "dados → smart control": a cédula é uma interação, não uma tabela de dados, e uma SmartTable com estrelas fica pouco usável no celular.
- **Como ficou (#22):** **Abrir votação** (admin, no detalhe do jogo, depois do horário de início) marca o jogo como Realizado, abre a janela de `votingWindowHours` e cria uma cédula (`Ballots`) para cada confirmado cadastrado, com um item por colega confirmado (sem ele mesmo), e avisa cada um por notificação. As notas ficam como rascunho em `BallotItems`, que só o dono lê e edita, e podem ser mudadas até o envio. **Enviar** confere se todos foram avaliados e se há no máximo um craque. Depois grava os votos em `Votes`, embaralhados, sem `createdAt` e, com `anonymousVotes` ligado, também sem o votante, e apaga o rascunho: nem o banco liga a nota a quem deu. **Encerrar votação** (admin) apaga os rascunhos não enviados e recalcula `Players.rating` e `totalGames` pelo método das configurações (média das médias por jogo, média simples ou últimos N jogos). As notas da partida só aparecem depois de encerrada, e só os agregados por jogador (média, votos, votos de craque). Quem ainda não tem o mínimo de jogos avaliados aparece "em avaliação", sem nota. Ficam para depois: abrir e encerrar sozinho no horário (job da #36) e o `blockVoting` de inadimplente, porque ainda não há regra de inadimplência.

### 6.5.1 Dia do jogo e pós-jogo (visão do jogador)
- **Dia do jogo (`GameDay.view.xml`):** botão grande **Cheguei** (na janela de check-in), lista de quem já chegou em ordem de chegada (`Avatar` + número) e, depois de publicados, o card **Times de hoje**: uma coluna por time com a cor do colete, jogadores, goleiro e força média. O próprio time fica destacado. O organizador do dia vê na mesma tela os botões de check-in, **Sortear**, **Trocar** e **Publicar** (seção 7.0.2).
- **Pós-jogo (`PostGame.view.xml`):** aba **Votação** (seção 6.5) e aba **Meus gols**, com `StepInput` de gols, para cada gol a escolha do assistente (lista de `Avatar`s do próprio time) e a lista de lançamentos do jogo com botão **Contestar**. Uma notificação avisa quando alguém credita uma assistência a você.
- **Rankings:** pódio + tabela (seção 7.0.3).

### 6.6 Financeiro
- **`Charges.view.xml`:** no topo, dois `GenericTile`s (**Total pendente** em vermelho, **Pago no ano** em verde). Abaixo, `IconTabBar` com contadores (**Pendentes** · **Em análise** · **Pagos**) + `SmartFilterBar` (tipo, competência, período) + `SmartTable` de `MyCharges` com status em `ObjectStatus` colorido. Aba vazia: `IllustratedMessage` "Tudo pago! ⚽".
- **`ChargeDetail.view.xml`** (`ObjectPageLayout`):
  - Seção **Dados:** `SmartForm` (descrição, tipo, competência/evento, vencimento, valor, status com criticality, motivo da rejeição).
  - Seção **Pagar com PIX** (card em destaque): valor grande, `Image` com o QR Code, campo com o **PIX copia e cola** e botão **Copiar** (`navigator.clipboard` + `MessageToast` "Código copiado, cole no app do seu banco"), favorecido e chave. Passo a passo em 3 etapas com ícones: *Copie → Pague no banco → Envie o comprovante*.
  - Seção **Comprovante:** `sap.m.upload.UploadSet` (exceção D2) enviando para a media stream `Charges(id)/comprovante` (PUT); depois `callFunction('/informarPagamento')`.
  - **Como ficou (#19):** o comprovante usa rotas próprias em vez da media stream do OData: `PUT /charges/:id/receipt` (só o dono, só com a cobrança `PENDING`/`REJECTED`, até 1 MB, JPG/PNG/WebP/PDF conferidos pela assinatura do arquivo) e `GET /charges/:id/receipt` (dono e admins). Assim o limite de tamanho, a checagem do conteúdo e quem pode ver ficam num lugar só (`srv/lib/receipts.js`), reaproveitado pela tela de aprovação (#20). O `UploadSet` só escolhe o arquivo; o app reduz a foto no navegador (JPEG, lado maior até 1600 px, ~200 KB) e envia. `informPayment()` exige comprovante quando `requireReceipt` está ligado e avisa os admins ativos. A página abre direto em **Pagar com PIX** quando a cobrança está em aberto.

### 6.7 Notificações e perfil
- **Notificações:** `SmartTable` de `Notifications` com botões **Marcar como lida** e **Marcar todas**; clique na linha navega para o `link` interno.
- **Perfil:** `SmartForm` editável (apelido, telefone, posição) + foto via `UploadSet` + botão **Alterar senha** (`Dialog`).
  - **Como ficou (#45):** `Me` aceita UPDATE só na própria linha e só em apelido, telefone e posição; os outros campos são `@readonly`, e o que vier neles é ignorado. Regras em `srv/lib/profile.js`.
    - **Posição até 2 horas antes do jogo:** a mudança vale na hora para os próximos jogos que começam em mais de 2 horas e ainda não têm times. Vagas e fila do jogo são por posição: quem está **confirmado** só muda se há vaga na posição nova (a antiga vai para a fila); sem vaga, continua como estava naquele jogo e não perde o lugar. Quem está **na fila** sai da antiga e entra no fim da nova. O perfil mostra em quais jogos a posição não mudou e por quê (`Me.positionNote`), e a troca vai para a auditoria.
    - **Foto:** `PUT`/`DELETE /me/photo` (a própria) e `GET /players/:id/photo` (quem está logado), só imagem e até 1 MB. O app reduz para cerca de 40 KB. `Players.photoUrl` guarda o endereço, novo a cada troca: o navegador pode guardar a imagem, e sem foto o campo fica vazio e o avatar mostra as iniciais. A foto aparece em todos os avatares dos dois apps.
    - **Senha:** diálogo próprio que pede a senha atual (`AuthService.changePassword`).

---

## 7. App do Administrador (`app/admin` — UI5 freestyle)

Mesmos padrões da seção 6.0, com o modelo em `/odata/v2/admin`. Mesmo login (rotas públicas iguais). O guard exige `isAdmin`; se não for admin, redireciona para `/player`. No app do jogador, admins veem o atalho **Administração** no menu do avatar.

`SideNavigation`: Painel · Jogadores · Eventos · Pagamentos · Caixa · Configurações · Auditoria.

| Menu | Views | Conteúdo com smart controls |
|---|---|---|
| **Painel** | `Dashboard.view.xml` | `f.GridContainer` com **cards e tiles** sobre a view `DashboardKpis`: próximo jogo (`ProgressIndicator` de vagas + `AvatarGroup`), **pagamentos aguardando aprovação** (tile com número, clicável), inadimplência (R$ e nº de jogadores), **saldo do caixa**, top 5 do ranking (lista com `Avatar` + `RatingIndicator`). Gráficos em **`SmartChart`**: presença por jogo, inadimplência por mês, entradas x despesas |
| **Jogadores** | `Players.view.xml`, `PlayerDetail.view.xml` | Lista: `SmartFilterBar` (status, tipo, posição, admin) + `SmartTable` (nome, apelido, e-mail, tipo, status, rating, % presença, pendência). Toolbar: **Novo jogador**, **Convidar**, **Reenviar convite**. Detalhe: `SmartForm` editável (dados pessoais, tipo, posição) + `SmartTable`s de presença, cobranças e notas por partida. Header: **Redefinir senha**, **Tornar admin / Remover admin**, **Inativar / Reativar** |
| **Novo jogador** | `Dialog` com `SmartForm` | `oModel.createEntry('/Players', { groupId: 'changes' })` → Salvar → pergunta se já quer enviar o convite |
| **Eventos** | `Events.view.xml`, `EventDetail.view.xml` | Lista: `SmartFilterBar` (tipo, status, período) + `SmartTable`. **Novo evento** abre o assistente da seção 7.0.1 (tipo → dados → cobrança → regras → publicar). Detalhe: `SmartForm` do evento; `SmartTable` editável de **presenças** (jogador ou convidado + quem convidou, status, presente, time, gols, assistências) com botão **Adicionar participante avulso**; `SmartTable` de **cobranças do evento**; `SmartChart` de barras com a média de notas por jogador (agregada, anônima). Seção **Faixas de preço** (`SmartTable` editável) e, no rateio, custo total + valor calculado. Header: **Publicar**, **Criar evento vinculado**, **Duplicar**, **Prestação de contas**, **Fechar lista**, **Sortear times**, **Registrar resultado**, **Abrir/Encerrar votação**, **Cancelar** |
| **Pagamentos** | `Payments.view.xml`, `PaymentDetail.view.xml` | `IconTabBar` (**Aguardando aprovação** · **Pendentes** · **Vencidos** · **Aprovados**) + `SmartFilterBar` (jogador, tipo, competência) + `SmartTable` com **seleção múltipla**. Toolbar: **Aprovar**, **Rejeitar** (`Dialog` com motivo), **Cancelar**, **Nova cobrança avulsa**, **Gerar mensalidades do mês**. Detalhe: `SmartForm` + prévia grande do comprovante (`Image` com zoom em `LightBox`, ou link do PDF) e botões grandes **Aprovar** / **Rejeitar** no rodapé |
| **Caixa** | `Cashflow.view.xml` | `SmartTable` editável de `Expenses` + `SmartChart` entradas x saídas por mês + `SmartForm` com o saldo (view `Balance`). Filtro por churrasco para a prestação de contas |
| **Configurações** | `Settings.view.xml`, `PixKeys.view.xml`, `EmailTemplates.view.xml` | **Central de Configurações** (seção 7.0): todos os parâmetros por grupo, chaves PIX, regras de notificação, modelos de e-mail e histórico de alterações |
| **Auditoria** | `Audit.view.xml` | `SmartFilterBar` (ação, usuário, período) + `SmartTable` só leitura |

- **Como ficou (#44):** a tela lê `AdminService.AuditEntries`, uma view só de leitura sobre o `AuditLog` com o nome de quem fez (sem jogador por trás, como nos jobs, aparece **Sistema**). O conteúdo cru de `details` não sai do servidor: `srv/lib/audit-log.js` monta o **Registro** (jogador, evento, cobrança...) e os detalhes em português, trocando IDs por nomes e códigos por textos. O texto de cada ação é o `@title` do tipo `AuditActions`; código novo sem texto quebra o teste. Filtros: ação, quem (só quem já aparece) e período, que é um `DateRangeSelection` próprio porque o filtro padrão de data e hora pediria também a hora. Tocar na linha abre os detalhes.
  - **Cadastro de jogadores e eventos:** criar, editar e apagar pelo admin também gera registro (`auditChanges`, em `srv/lib/audit.js`). A edição grava só os campos que mudaram, com o antes e o depois, lidos do banco: entra também o que o servidor ajustou junto, como o prazo ao mudar a data. Salvar sem mudar nada não registra. O CPF vai mascarado. Mudar uma faixa de preço conta como edição do evento, e os jogos criados pelo job aparecem como "Sistema".

- **Como ficou (#20):** as ações `approve()`, `reject(reason)` e `cancel(reason)` são do `AdminService.Charges` (`srv/lib/payment-actions.js`). Cada uma só muda a cobrança se ela ainda estiver no status esperado (update condicional); se outro admin mexeu antes, volta 409 e a tela avisa. Rejeitar exige motivo, porque o jogador vê o texto. Em massa, o app manda uma chamada por cobrança no mesmo `$batch`, cada uma no seu changeset: as que falham não desfazem as outras, e o resumo diz quais falharam e por quê. Aprovar também vale para cobrança `PENDING`/`REJECTED` (pagamento em dinheiro, sem comprovante). A nova cobrança avulsa e as mensalidades geradas já saem com o PIX copia e cola e avisam o jogador. Toda ação vai para a auditoria. Cobranças não se editam nem se apagam pelo OData (405): corrigir é cancelar e criar outra.

- **Como ficou (#21):** o mês de cada entrada e saída é gravado como texto (`cashMonth`, AAAA-MM): na cobrança, o mês da aprovação no fuso do grupo; na despesa, o da data dela. As views `CashflowEntries` (cobranças aprovadas + despesas, uma linha cada, com mês e evento) e `Balance` (arrecadado − despesas) somam sem funções de data, que mudam entre SQLite e Postgres. `CashflowEntries` é agregável: o `SmartChart` e o resumo do filtro pedem só os totais e o banco soma (o adapter V2 traduz para `$apply`). O mesmo filtro (evento, mês) vale para o gráfico e para a tabela de despesas, e com filtro aparece o total só daquele evento (prestação de contas, #28). Chave PIX: o formato é conferido conforme o tipo (CPF e CNPJ com dígitos verificadores, telefone com DDD, e-mail, aleatória como UUID) e gravado como o DICT usa; chave usada em cobrança, evento ou tipo de evento não se apaga, só se desativa, e a padrão das configurações nem se desativa. O anexo da despesa usa as mesmas regras do comprovante (`PUT/GET /expenses/:id/attachment`, só admins). Menu: Configurações → Geral · Chaves PIX.

- **Como ficou (#24):**
  - **Números do topo:** `DashboardKpis` (uma linha, ID = 1) e o top 5 (`TopPlayers`) são calculados no servidor (`srv/lib/dashboard.js`), não numa view do banco. Dependem do "hoje" no fuso do grupo (vencidas) e do mínimo de jogos da Central de Configurações (quem está "em avaliação" fica fora do top 5).
  - **Próximo jogo:** o jogo aberto ou com a lista fechada mais perto que ainda não começou.
  - **Inadimplência:** cobrança pendente ou rejeitada com vencimento antes de hoje (R$, jogadores e cobranças).
  - **Gráficos:** os `SmartChart`s usam as views agregáveis `AttendanceFacts` (um confirmado por linha, em jogo publicado) e `OpenChargeFacts` (cobranças em aberto com o mês do vencimento em texto, tirado da data com `substring`/`cast`, que valem no SQLite e no Postgres), mais o `CashflowEntries` da #21. O app manda o recorte de datas: jogos de 3 meses para trás a 2 semanas à frente, vencidas antes de hoje, caixa dos últimos 12 meses.
  - **Cards que abrem a tela filtrada:**
    - Aguardando aprovação → `#/pagamentos?aba=aguardando`
    - Inadimplência → `#/pagamentos?aba=vencidas`
    - Saldo → Caixa
    - Próximo jogo → detalhe do evento
    - Linha do top 5 → detalhe do jogador

**Convite de jogador:** admin cadastra nome, e-mail, CPF, nascimento, tipo e posição → **Convidar** → e-mail com link `.../player/#/convite/{token}` (validade 7 dias) → jogador define a senha → status `ATIVO`.

**Redefinir senha pelo admin:** gera uma senha temporária exibida uma única vez num `Dialog` (ou enviada por e-mail) e marca `mustChangePassword = true`. O admin **nunca** vê a senha atual.

**Tornar admin:** adiciona o papel `Admin`; vale no próximo login/refresh do token. Não é permitido remover o último admin.

**Sortear times:** ver seção 7.0.2. A tela `GameDay` é a mesma do app do jogador, com todas as ações liberadas para o admin.

### 7.0 Central de Configurações (nova funcionalidade)

**Princípio:** toda regra de negócio que possa variar é um **parâmetro**, nunca um valor fixo no código. O admin muda pelo app, sem deploy. Os padrões abaixo refletem as decisões da seção 1.5. Por exemplo, o **bloqueio por inadimplência existe, mas vem desligado**.

**Tela (`Settings.view.xml`):** `ObjectPageLayout` com barra de âncoras, uma seção por grupo. Cada seção é um `SmartForm` ligado a um `@UI.FieldGroup` do singleton `Settings`. Os parâmetros de liga/desliga são `SmartField` Boolean (switch) e os campos dependentes ficam visíveis/editáveis só quando o switch está ligado (`@UI.Hidden` / `@Common.FieldControl` calculado no backend). Botões **Editar / Salvar / Cancelar** e **Restaurar padrões do grupo**. Cada alteração vai para o `AuditLog` com valor antigo e novo, e uma aba **Histórico** mostra quem mudou o quê.

| Grupo | Parâmetro | Tipo | Padrão |
|---|---|---|---|
| **Geral** | Nome do grupo, logo, cor de destaque | texto / imagem / cor | "Futebol de Terça", —, `#1B8A3A` |
| | Dia da semana e hora padrão do jogo, duração, local padrão | lista / hora / min / texto | Terça, 20:00, 60 min, — |
| **Tipos de evento** | Cadastro de tipos (nome, categoria, ícone, cor, cobrança padrão, faixas de preço, PIX, convidados, vagas, prazos) | `SmartTable` de `EventTypes` | Jogo de terça, Churrasco, Confraternização de fim de ano |
| | Cobrança agrupada (uma cobrança com o total do jogador + convidados) | switch | Ligado |
| **Agenda automática** | Criar jogos automaticamente (recorrência semanal) | switch | Ligado |
| | Quantas semanas à frente criar | número | 2 |
| | Publicar automaticamente (já pedir confirmação) | switch | Ligado |
| | Criar churrasco junto com o jogo | switch | Desligado |
| **Presença** | Vagas de linha / goleiro | número | 14 / 2 |
| | Prazo de confirmação (horas antes do jogo) | número | 4 |
| | Permitir confirmar após o prazo (se houver vaga) | switch | Ligado |
| | Lista de espera com promoção automática | switch | Ligado |
| | Permitir desistir após o prazo | switch | Ligado |
| | Permitir ir só ao churrasco | switch | Ligado |
| | Sugerir churrasco ao confirmar o jogo | switch | Ligado |
| **Convidados** | Permitir convidados no jogo / no churrasco | switch / switch | Ligado / Ligado |
| | Máximo de convidados por jogador por evento | número | 2 |
| | Convidado só garante vaga após o prazo | switch | Ligado |
| | Valor da diária do convidado / churrasco do convidado | moeda | = diária avulso / = churrasco |
| | Cobrança no nome de quem convidou | switch | Ligado |
| **Financeiro** | Valor da mensalidade / diária do avulso / churrasco padrão | moeda | a definir |
| | Dia de vencimento da mensalidade | número (1–28) | 10 |
| | Gerar mensalidades automaticamente (dia do mês) | switch + número | Ligado, dia 1 |
| | Prazo para pagar diária/churrasco (dias após o evento) | número | 3 |
| | Chave PIX da mensalidade / diária / churrasco padrão | lista (PixKeys) | — |
| | Exigir comprovante para informar pagamento | switch | Ligado |
| | Guardar comprovantes por (meses) | número | 6 |
| **Inadimplência** | Enviar lembretes de vencimento | switch | **Ligado** |
| | Lembrar X dias antes / a cada Y dias depois do vencimento | número / número | 2 / 3 |
| | **Bloquear confirmação de presença de inadimplentes** | switch | **Desligado** |
| | ↳ Tolerância (dias após o vencimento) / valor mínimo em aberto | número / moeda | 15 / R$ 0,01 |
| | ↳ Bloquear também churrasco / votação | switch / switch | Desligado / Desligado |
| | Multa por atraso | switch + % ou R$ | Desligado |
| | Mostrar lista de pendências para todo o grupo (transparência) | switch | Desligado |
| **Faltas** | Registrar falta quando confirmou e não foi (check-in) | switch | Desligado |
| | ↳ Prazo para desistir sem contar falta (horas antes) | número | 4 |
| | ↳ Multa por falta | switch + moeda | Desligado |
| | ↳ Suspender após N faltas / por quantos jogos | switch + número + número | Desligado, 3, 1 |
| **Votação** | Habilitar votação | switch | Ligado |
| | Abrir automaticamente X horas após o jogo / janela (horas) | número / número | 2 / 48 |
| | Votos anônimos | switch | Ligado |
| | Craque da partida | switch | Ligado |
| | Jogos mínimos para exibir o rating | número | 3 |
| | Cálculo do rating: média das médias por jogo / média simples / últimos N jogos | lista + número | Média das médias, todos |
| | Rating visível para: todos / só o próprio jogador e admins | lista | Todos |
| **Dia do jogo / sorteio** | Quem pode sortear | lista | Admin + organizador do dia |
| | Check-in pelo próprio jogador / janela (min antes e depois do início) | switch / números | Ligado / 30 / 30 |
| | Modo de sorteio | lista (Equilibrado, Aleatório, Ordem de chegada, Capitães) | Equilibrado |
| | **Jogadores de linha por time** / goleiro por time | número / número (0 ou 1) | **6** / 1 |
| | Número de times automático ou fixo | switch + número | Automático |
| | Sobra de jogadores | lista (Time de espera, Distribuir) | Time de espera |
| | Sem goleiro suficiente | lista (Rodízio, Sem goleiro) | Rodízio |
| | Cores dos coletes | lista de texto | Laranja, Verde, Sem colete |
| | Rating padrão do novato/convidado / força pelos últimos N jogos | número / número | 3,0 / 10 |
| | Peso das estatísticas (gols+assist.) na força | 0–1 | 0 |
| | Equilibrar posições de linha / evitar repetir duplas (últimos M jogos) | switch / switch + número | Ligado / Ligado, 3 |
| | Soluções geradas / tolerância para sortear entre as melhores | número / % | 300 / 3% |
| | Atrasado entra no | lista (Time de espera, Time mais fraco) | Time de espera |
| | Restrições juntos/separados | `SmartTable` de `DrawConstraints` | — |
| **Artilharia e assistências** | Habilitar estatísticas | switch | Ligado |
| | Quem lança os gols | lista (Próprio jogador, Qualquer participante, Organizador/admin) | Próprio jogador |
| | Validação | lista (Automática com contestação, Confirmação por colega, Aprovação do admin) | Automática |
| | Prazo de contestação (horas) / máximo de gols por jogo | número / número | 24 / 15 |
| | Registrar gol contra / registrar partidas e placares | switch / switch | Desligado / Desligado |
| | Início da temporada / critério de desempate | data / lista | 1º de janeiro / menos jogos, mais assistências |
| **Notificações** | Canal por tipo de aviso (no app, e-mail) — matriz | `SmartTable` de `NotificationRules` | Tudo no app; e-mail para convite, senha, novo jogo, cobrança e aprovação |
| | Lembrete de confirmação X horas antes do prazo | número | 24 |
| | Horário silencioso (não enviar entre) | hora / hora | 23:00 / 07:00 |
| | Modelos de e-mail (assunto e corpo com variáveis `{{nome}}`, `{{data}}`, `{{valor}}`, `{{link}}`) | `SmartTable` de `EmailTemplates` | Modelos padrão |
| **Segurança** | Tentativas de login antes de bloquear / minutos bloqueado | número / número | 5 / 15 |
| | Validade do convite (dias) / do link de senha (min) / da sessão (dias) | número | 7 / 30 / 7 |
| | Tamanho mínimo da senha | número | 8 |
| **Privacidade (LGPD)** | Texto dos termos de uso / versão | texto longo / texto | modelo padrão / 1 |
| | Exigir novo aceite quando a versão mudar | switch | Ligado |

**Regras técnicas da configuração**
- **Leitura centralizada:** `srv/lib/settings.js` com cache em memória, invalidado no `after('UPDATE', 'Settings')`. Nenhum handler lê constantes; todos chamam `settings.get('<campo do Settings>')`, ex.: `settings.get('maxLoginAttempts')`. Campo com padrão nunca fica vazio (o seed completa e o AdminService recusa null).
- **Validação no backend** (`before('UPDATE', 'Settings')`): faixas válidas (ex.: vencimento entre 1 e 28), dependências (bloqueio ligado exige tolerância definida) e chaves PIX ativas.
- **Sem efeito retroativo:** ao criar um evento ou uma cobrança, os valores vigentes (vagas, prazo, valores, PIX) são **copiados** para o registro. Mudar a configuração afeta só o que for criado depois. O admin pode ajustar manualmente um evento já criado.
- **Jogos e jobs seguem a configuração:** o GitHub Actions chama um único `POST /jobs/tick` **a cada hora**, e o backend decide o que rodar naquele momento com base nos parâmetros (dia de gerar mensalidade, horário de lembrete, horário silencioso etc.). Assim os horários também ficam configuráveis pelo app, sem mexer no workflow.
- **Visibilidade para o jogador:** o app do jogador lê uma projeção somente leitura `PublicSettings` (valores, regras de convidados, prazo, se o bloqueio está ligado) para mostrar as regras na tela, como "confirmação até 16h" ou "você pode levar até 2 convidados".

**Como ficou (#34): tela de Configurações**
- **Uma fonte só:** os grupos e rótulos estão em `srv/annotations/settings.cds` (`@UI.FieldGroup`, na ordem das seções). A tela monta os formulários a partir deles; um teste garante que todo parâmetro está num grupo.
- **Campos dependentes** aparecem só com o switch ligado; a regra fica na tela (`VISIBLE` em `Settings.controller.js`), e o servidor continua validando o que é obrigatório.
- **Restaurar padrões:** ação `restoreDefaults(groupName)`, que grava pelo próprio `Settings` (valida e registra). Não mexe em valores em R$ sem padrão, chaves PIX, textos nem na versão dos termos.
- **Histórico:** entidade virtual `SettingsHistory`, lida do `AuditLog`, com rótulos e valores legíveis.
- **Tabelas:** `DrawConstraints` fica na seção do sorteio. `EventTypes`, `PixKeys`, `NotificationRules` e `EmailTemplates` já tinham tela própria e ganharam um link na seção, em vez de aparecerem em dois lugares.
- **Identidade:** `GET /branding` (aberto, para o login) leva nome, cor e logo aos dois apps. O logo é enviado por `PUT /branding/logo`, só por admin.
- **Ainda sem efeito**, e assim marcados na tela: `allowBarbecueOnly`, `guestBarbecueFee`, `defaultBarbecueFee`, `trackMatches`, `ratingVisibility`, `termsText` e `requireReacceptance`.

**Como ficou (#35): inadimplência e faltas**
- **Desligado por padrão:** sem ligar os parâmetros, nada bloqueia nem cobra. Regras em `srv/lib/standing.js`.
- **Bloqueio:** conta cobrança pendente ou rejeitada, vencida há mais de `blockGraceDays`, somando `blockMinAmount` ou mais. Pagamento informado já libera. Vale para jogo; evento social e votação têm parâmetro próprio. O motivo aparece antes do clique, com link para o Financeiro. O organizador ainda pode marcar a chegada de quem apareceu.
- **Multa por atraso:** uma por cobrança, em % ou R$, e só para o que vence a partir do dia em que foi ligada (`lateFeeSince`). Multa não gera multa; cancelar a cobrança cancela a multa em aberto, e multa cancelada não volta.
- **Faltas:** conferidas uma vez por jogo, no dia seguinte. Falta quem confirmou e não fez check-in, ou desistiu a menos de `withdrawWithoutAbsenceHours` do início (a tela avisa antes). Jogo em que ninguém fez check-in não gera falta por ausência.
- **Suspensão:** `suspendedUntil` é a data do último jogo perdido. O jogador sai dos jogos em que já estava, a vaga vai para a fila e a contagem recomeça. O admin pode mudar a data no cadastro.
- **Abonar falta** (admin): desfaz a última falta, a multa dela em aberto e a suspensão em vigor.
- **Pendências do grupo:** botão no Financeiro do jogador, só com `showGroupPendingCharges` ligado.
- **Quando roda:** multas e faltas são aplicadas pelo job diário (#36).

### 7.0.1 Cadastro de eventos (jogo, churrasco, fim de ano e outros)

**Tipos de evento configuráveis** (Central de Configurações → *Tipos de evento*, `SmartTable` editável de `EventTypes`). O admin cria quantos tipos quiser. Padrões entregues:

| Tipo | Categoria | Cobra? | Convidados | Vagas | Votação |
|---|---|---|---|---|---|
| Jogo de terça | `JOGO` | Diária só para avulso/convidado | Sim | Sim (linha/goleiro) | Sim |
| Churrasco | `SOCIAL` | Sim, valor por pessoa | Sim | Não | Não |
| Confraternização de fim de ano | `SOCIAL` | Sim, valor por pessoa ou rateio | Sim | Opcional | Não |
| Outro (torneio, aniversário do grupo...) | `JOGO` ou `SOCIAL` | Configurável | Configurável | Configurável | Só `JOGO` |

Cada tipo traz os **padrões** que pré-preenchem o evento: ícone, cor, valores, PIX, convidados, vagas, prazo de confirmação. No evento, tudo pode ser alterado.

**Formas de cobrança por evento** (`modoCobranca`):
- `POR_PESSOA` (padrão): valor fixo por participante, com **faixas de preço** (ver abaixo).
- `RATEIO`: o admin informa o **custo total** e, ao fechar a lista, o sistema divide pelo número de pagantes (com arredondamento para cima em centavos) e gera as cobranças. Mostra ao jogador uma **estimativa** ("~R$ 45 com 20 confirmados") enquanto a lista está aberta.
- `GRATUITO`: só confirmação de presença, sem cobrança (ex.: caixa do grupo paga tudo).

**Faixas de preço** (`EventPrices`, composição do evento). Permite valores diferentes por perfil, por exemplo:

| Faixa | Valor |
|---|---|
| Jogador do grupo | R$ 50,00 |
| Convidado | R$ 60,00 |
| Criança até 12 anos | R$ 25,00 |
| Criança até 5 anos | Grátis |

O jogador confirma a si mesmo na faixa "Jogador" e, para cada convidado, escolhe a faixa (ex.: esposa = Convidado, filho = Criança até 12). Cada participante gera uma linha de cobrança no nome do jogador, ou uma cobrança única com o total, conforme o parâmetro `cobrancaAgrupada`.

**Vínculo com o jogo (opcional):** um evento social pode ficar **vinculado** a um jogo (ex.: churrasco depois do jogo de terça), e então aparece no card do jogo e no diálogo "Bora pro churrasco?". Pode também ser **independente**, em outra data, como a confraternização de fim de ano num sábado de dezembro.

**Tela do admin — Novo evento** (`sap.m.Wizard`, cada passo com `SmartForm`):
1. **Tipo:** escolha do tipo (cards com ícone). Os padrões do tipo preenchem os próximos passos.
2. **Dados:** título, data, hora início/fim, local, descrição, imagem de capa opcional (`UploadSet`), vínculo opcional com um jogo.
3. **Cobrança:** modo (`SegmentedButton` Por pessoa / Rateio / Gratuito), `SmartTable` editável de **faixas de preço** ou custo total, chave PIX, prazo de pagamento.
4. **Regras:** vagas (opcional), prazo de confirmação, convidados (sim/não, máximo por jogador), quem é convidado (todos os ativos, só mensalistas ou seleção manual).
5. **Revisar e publicar:** resumo em card + **Salvar rascunho** ou **Publicar** (notifica os convidados do evento).

Ações extras no detalhe do evento: **Duplicar** (ex.: copiar o fim de ano do ano passado), **Fechar lista** (no rateio, calcula e gera as cobranças), **Prestação de contas** (custo real x arrecadado, lançando despesas no Caixa), **Cancelar**.

**Visão do jogador:** a Agenda lista todos os eventos com ícone/cor do tipo e capa. O detalhe mostra descrição, faixas de preço (ou estimativa do rateio), quem vai (`AvatarGroup`) e o botão **Vou / Não vou**. Ao confirmar um evento pago, o app oferece levar convidados (com escolha de faixa) e depois vai direto para o pagamento PIX com o total.

- **Como ficou (#25):**
  - **Seeds:** Jogo de terça, Churrasco (por pessoa, até 3 convidados, faixas 50 / 60 / 25 / 0) e Confraternização de fim de ano (por pessoa, prazo de 72 h, faixas 80 / 80 / 40 / 0). Só são criados se ainda não houver tipo daquela categoria.
  - **Cadastro de tipos** (Configurações → Tipos de evento): `SmartTable` com o ícone na cor do tipo. Tocar na linha abre um diálogo com os campos do tipo e as faixas padrão; tudo grava num `$batch` só.
    - Regras no servidor (`srv/lib/event-types.js`): cor `#RRGGBB`, ícone `sap-icon://`, valores não negativos.
    - A categoria não muda depois que o tipo tem eventos.
    - Tipo usado não se apaga: desative.
    - O último tipo de jogo ativo não se apaga nem se desativa.
  - **Assistente** (`#/eventos/novo`, que é o que o **Novo evento** da lista abre agora):
    - Os padrões vêm da function `eventDefaults(tipo, data, hora)`, o mesmo cálculo do servidor ao gravar. Prazos que o admin não mexeu acompanham a data e a hora.
    - O evento nasce num POST só, com as faixas e, na seleção manual, os chamados. A capa sobe logo depois. Por fim vem o **Publicar**, se for o caso.
    - **Desvio:** controles `sap.m` simples num modelo JSON em vez de um `SmartForm` por passo. O evento ainda não existe, e as faixas e a seleção não cabem num `SmartForm`.
    - A capa usa o `FileUploader` (o mesmo do comprovante e do anexo do caixa) em vez do `UploadSet`.
  - **Público "seleção":** os escolhidos ficam como presenças pendentes no rascunho. **Publicar** avisa só eles e não chama mais ninguém. Sem ninguém escolhido, não publica.
  - **Faixas:** só no modo por pessoa. O rateio e o gratuito não copiam as faixas do tipo. No detalhe do evento, as faixas aparecem só para leitura.
  - **Capa:** rotas `PUT`/`DELETE`/`GET /events/:id/cover` (`srv/lib/event-cover.js`).
    - Só imagem (JPG, PNG ou WebP), até 1 MB, conferida pela assinatura. O app reduz a foto antes de enviar.
    - Só admins enviam e tiram a capa.
    - Qualquer usuário logado vê a capa, menos a de rascunho, que só os admins veem.
    - O campo `hasCover` diz se há capa.
  - **Duplicar** (`duplicate(data)`): copia como rascunho, com as faixas. Os prazos andam junto e mantêm a mesma antecedência. A data sugerida é uma semana depois.
  - **Criar evento vinculado** (`createLinkedEvent(tipo)`), só a partir de um jogo: mesmo dia, local e público. O evento começa no fim do jogo e dura 3 h, sem passar da meia-noite. O vínculo também pode ser escolhido no assistente: se houver jogo no mesmo dia, ele vem sugerido.
  - **"Bora pro churrasco? 🍖":** o `confirm()` do jogo devolve o evento social vinculado e aberto em que o jogador ainda não respondeu, com o valor da faixa de jogador e quantos já vão. Isso respeita o switch "Sugerir churrasco ao confirmar o jogo".
    - **Bora!** confirma o churrasco. Se a confirmação gerar cobrança, o app vai direto para `financeiro/{chargeId}`.
    - A cobrança por faixa ao confirmar evento social é a #26; até lá, o app só mostra a confirmação.
- **Como ficou (#26):**
  - **Por pessoa:** `confirm(priceTierId)` grava a faixa em `Attendances.priceTier`.
    - Sem faixa informada, vale a primeira que não é de convidado. Faixa de convidado ou de outro evento é recusada.
    - No app, o jogador só escolhe quando há mais de uma faixa de jogador.
    - Com a vaga garantida, nasce a cobrança `EVENT` com o PIX do evento (ou o do churrasco padrão), vencendo em `paymentDeadline`, e o app vai direto para `financeiro/{chargeId}`.
    - Na lista de espera não há cobrança; ela nasce na promoção. Faixa de valor zero não gera cobrança.
  - **Uma função só** (`syncCharges` em `srv/lib/event-charges.js`) acerta o que o jogador deve: ele mais os convidados dele (`Guests.invitedBy`, cadastro na #27).
    - É chamada ao confirmar, desistir e ser promovido; a #27 vai chamá-la ao levar ou tirar convidado.
    - Cobrança paga ou em análise nunca muda; devolução fica com o admin.
    - Cobrança em aberto com o valor errado é cancelada e sai outra, com o PIX do valor novo.
  - **`groupedCharges`:**
    - Ligado: uma cobrança com o total. Se parte já foi paga, sai só a diferença.
    - Desligado: uma cobrança por participante (`Charges.attendance`).
  - **Desistir** cancela a cobrança pendente ou rejeitada (desistir só é possível antes do evento).
  - **Rateio:** confirmar só registra. A agenda mostra a estimativa ("~R$ 50,00 por pessoa com 2 confirmado(s)").
    - **Fechar lista** (`closeList()`, qualquer evento aberto) passa o evento para `CLOSED`.
    - No rateio, calcula `splitAmount` = custo ÷ confirmados pagantes (convidados contam; quem o admin incluiu "sem cobrança" não, #27), em centavos inteiros arredondados para cima (R$ 100 ÷ 3 = R$ 33,34), e gera as cobranças, agrupadas por jogador ou uma por pessoa.
    - Depois de fechada, a desistência não cancela a cobrança do rateio.
  - **Gratuito:** nunca cobra, nem ao fechar a lista.
  - **Faixas no evento:** o admin edita no detalhe (**Editar faixas**).
    - O valor novo vale para quem confirmar depois.
    - Faixa que alguém já escolheu não se apaga.
    - Evento encerrado ou cancelado não muda.
  - **Agenda e detalhe do jogador:** campo **Valor** (faixas, estimativa ou valor do rateio, "Gratuito") e **Minha faixa**.

- **Como ficou (#28): prestação de contas**
  - **Botão Prestação de contas** no detalhe do evento (admin, fora do rascunho) abre a página `eventos/{id}/prestacao-de-contas`.
  - **Números** (campos calculados de `AdminService.Events`, `srv/lib/accountability.js`):
    - **Arrecadado:** cobranças aprovadas do evento, o mesmo critério do Caixa.
    - **A receber:** cobranças em aberto (pendentes, em análise ou rejeitadas). Cobrança cancelada não conta.
    - **Custo real:** despesas do caixa ligadas ao evento (`Expenses.event`).
    - **Sobra ou falta** = arrecadado − custo real, em verde ou vermelho. **Se todos pagarem** soma o a receber.
  - **Nova despesa** ali mesmo: o mesmo diálogo do Caixa (agora um módulo comum, `newExpense.js`), com o evento fixo e a categoria Churrasco. A despesa entra no Caixa já com o evento.
  - A página lista as despesas e as cobranças do evento (sem as canceladas).
  - **Copiar resumo** e **Mandar no WhatsApp** (`wa.me`): texto pronto com os totais, as despesas e o resultado. Não leva nomes de quem pagou ou deve.
  - Cada evento tem a própria conta: o churrasco vinculado ao jogo não soma com o jogo.

- **Como ficou (#39): pagar antes ou depois**
  - `Events.paymentTiming` (`BEFORE`/`AFTER`), só em evento social que cobra, com padrão por tipo (`defaultPaymentTiming`). Vazio em evento antigo: tudo como era.

  | | Antes do evento | Depois do evento |
  |---|---|---|
  | **Por pessoa** | Cobra ao confirmar, com prazo até a véspera | Cobra ao confirmar, com prazo para depois |
  | **Rateio** | Custo previsto obrigatório; fechar a lista divide e cobra | Custo é só estimativa; fechar a lista não cobra. Depois, **Ratear custo** |

  - **Ratear custo** (`splitCosts(totalCost)`, no detalhe e na prestação de contas): divide o gasto real entre os confirmados pagantes, uma vez só. Sem valor, usa a soma das despesas do evento. Funciona com a lista fechada ou o evento realizado.
  - Até ratear, o admin ainda inclui participante com a lista fechada: quem chegou no dia também divide.
  - **Comprar com o saldo:** no pagamento antes, a prestação de contas mostra quanto já dá para gastar (arrecadado − gasto) e o saldo do caixa do grupo.
  - Cobrança não nasce vencida: quem confirma depois do prazo paga no mesmo dia, e o rateio feito mais tarde ganha o prazo padrão a partir de hoje.

### 7.0.2 Dia do jogo: check-in e sorteio de times

**Fluxo no dia**
1. **Check-in (quem chegou):** a lista de presença do jogo vira uma tela de chegada. O **organizador do dia** marca quem chegou (`SegmentedButton` Chegou / Faltou em cada cartão). O jogador também pode tocar **Cheguei** no próprio app numa janela configurável (padrão: 30 min antes até 30 min depois do início). A ordem de chegada é gravada (`ordemChegada`) e serve de critério de desempate e de lista de espera. Quem chegou sem ter confirmado pode ser incluído ali mesmo, assim como convidados.
2. **Sorteio:** com os presentes definidos, **Sortear times**. Só entra no sorteio quem fez check-in.
3. **Revisão:** o resultado aparece em colunas, uma por time, com cor do colete, força total/média e um **indicador de equilíbrio** ("diferença de 3%"). O organizador pode **trocar dois jogadores** manualmente (arrastar ou selecionar par → Trocar). O indicador é recalculado na hora.
4. **Publicar:** os times ficam visíveis para todos no app (card "Times de hoje" na Início e no detalhe do jogo), com notificação e botão **Compartilhar no WhatsApp** (texto pronto com times e cores).
5. **Chegou atrasado:** **Adicionar ao jogo** coloca o jogador no time de espera ou no time mais fraco, conforme configuração, sem refazer o sorteio.

**Quem pode sortear** (configurável): só admin, admin + **organizador do dia** (padrão; um jogador designado no evento), ou qualquer confirmado presente.

**Transparência anti-"panela":** cada sorteio grava semente (seed), critérios, quem executou e horário (`DrawLogs`). Se alguém sortear de novo depois do primeiro resultado, o app mostra para todos "Sorteio refeito 2 vezes por Fulano". Os times publicados ficam travados; mudanças depois disso ficam no histórico.

**Quantidade de jogadores e formato (configurável)**
- **Jogadores de linha por time** (padrão 6) e **goleiro por time** (padrão 1; 0 para rodízio de goleiro).
- **Número de times:** automático = `presentes de linha ÷ jogadores por time` (arredondado para baixo) ou fixo.
- **O que fazer com a sobra:** *Time de espera* (padrão: os que sobram formam o próximo time e são completados por quem chegar; formato "quem perde sai") ou *Distribuir* (alguns times ficam com um jogador a mais).
- **Faltou goleiro:** jogador de linha vai para o gol em rodízio (marcado no time) ou time sem goleiro fixo.
- **Cores dos coletes:** lista configurável (ex.: Laranja, Verde, Sem colete), atribuídas em ordem aos times.

**Modos de sorteio** (configurável; padrão *Equilibrado*):
| Modo | Como funciona | Quando usar |
|---|---|---|
| **Equilibrado** (recomendado) | Algoritmo abaixo, usando a força de cada jogador | Padrão do grupo |
| Aleatório puro | Embaralha (respeitando goleiros) | Jogo festivo |
| Ordem de chegada | Primeiros N formam o time 1, próximos N o time 2... | Pelada "clássica" |
| Capitães | O app sugere 2 capitães (maiores ratings ou escolhidos) e eles escolhem alternadamente no app (ordem 1-2-2-1) | Quando o grupo prefere escolher |

**Algoritmo do modo Equilibrado (como escolher o melhor time)**

*1. Força de cada jogador*
```
força = rating (0–5)                                   // média das votações (seção 5.4)
      + pesoEstatisticas × (gols + assistências por jogo, normalizado 0–1)   // opcional, padrão 0
jogador sem rating (novato / convidado) → ratingPadraoNovato (padrão 3,0) ou nota inicial definida pelo admin
```
O rating usado é o da **média dos últimos N jogos** (configurável), para refletir a fase atual.

*2. Montagem inicial (snake draft)*
- Goleiros primeiro: ordenados por força e distribuídos um por time.
- Linha: ordenada por força e distribuída em "cobra" (time 1, 2, 3, 3, 2, 1, 1, 2...). Se o equilíbrio por posição estiver ligado, faz isso dentro de cada grupo (Defesa, Meio, Ataque, se o jogador informou a posição preferida).

*3. Otimização com variedade* (ótimo para até ~40 jogadores, roda em milissegundos no backend)
- Gera **K soluções** (padrão 300): cada uma parte do snake draft com embaralhamento dentro de "faixas" de jogadores de força parecida e aplica **trocas 1-a-1** entre times enquanto o custo cair (busca local / hill climbing).
- **Custo** de uma solução:
  ```
  custo = w1 × desvio-padrão da força total dos times          // equilíbrio (principal)
        + w2 × desequilíbrio de posições (defesa/meio/ataque)
        + w3 × nº de duplas que jogaram juntas nos últimos M jogos  // evita repetir os mesmos times
        + w4 × violações de restrições (juntos/separados)
  ```
- Entre as soluções com custo até **X% do melhor** (padrão 3%), escolhe **uma aleatoriamente**. Os times saem equilibrados, mas não repetem toda semana nem dão para "adivinhar".
- **Restrições opcionais** (`DrawConstraints`, mantidas pelo admin): pares que devem jogar **juntos** (ex.: pai e filho convidado) ou **separados** (ex.: os dois melhores goleiros-linha).

*4. Resultado:* times com força total e média, indicador de equilíbrio `(maior − menor) ÷ média`, seed e parâmetros usados, tudo gravado em `DrawLogs`.

**Como ficou (#29): check-in, organizador do dia e ordem de chegada**
- **Cheguei:** só para quem está confirmado, com `selfCheckin` ligado e dentro da janela (`checkinMinBefore` / `checkinMinAfter`). O número de chegada é dado com o jogo travado, então dois toques ao mesmo tempo não repetem número. Fora da janela, a tela diz quando abre ou que já fechou.
- **Organizador do dia:** o admin escolhe (ou tira) no detalhe do evento; qualquer jogador ativo serve. Ainda não há aviso automático para quem foi escolhido.
- **Chegou / Faltou:** admin e organizador marcam a partir do dia do jogo, até ele ser encerrado ou cancelado, sem depender da janela do Cheguei. Faltou mantém a pessoa como confirmada, tira da ordem de chegada e fecha o buraco na numeração; quem desiste depois de chegar também sai da ordem.
- **Quem apareceu sem confirmar:** incluído na hora, vira confirmado **mesmo com as vagas cheias** (o sorteio trata a sobra) e gera a cobrança normal (diária do avulso, convidado no nome de quem trouxe). Convidado "sem cobrança" só pelo admin.
- **Permissão** (`gameDayAccess`, em `srv/lib/game-day.js`, a mesma para #30 e #31): admin faz tudo; o organizador sempre marca a chegada e sorteia se `whoDraws` não for `ADMIN`; com `CONFIRMED`, qualquer confirmado **que já fez check-in** marca a chegada e sorteia.
- **Sorteio:** `drawPool` devolve só confirmados com check-in, na ordem de chegada; a #30 deve usar apenas essa lista.
- **Atrasado:** com os times publicados, **Pôr num time** leva ao time de espera (criado se não existir) ou ao de menor força total, conforme `latecomerGoesTo`. Os outros times não mudam.
- **Tela:** `GameDay` no app do jogador, aberta pelo botão **Dia do jogo** (Início, detalhe do evento e detalhe do evento no admin), relida a cada 30 s. Quem não organiza vê só confirmados e fila. Times, troca, publicação e item de menu vieram na #31 (abaixo).

**Como ficou (#30): algoritmo do sorteio**
- **Três arquivos:** `srv/lib/draw.js` é a função pura (semente → times), `srv/lib/strength.js` calcula a força e `srv/lib/team-draw.js` lê os dados e grava. A ação é `PlayerService.drawTeams(eventId)`, para quem tem `canDraw`; o botão veio na #31.
- **Força:** média dos últimos N jogos avaliados. Sem jogo avaliado, vale o rating, depois a nota inicial, depois a nota do novato (convidado usa sempre esta). Com `statsWeight`, soma peso × gols + assistências por jogo, de 0 a 1 em relação ao melhor entre os presentes.
- **Times:** no automático, linha ÷ jogadores por time, com **no mínimo 2 times** (10 de linha viram 5 × 5). Se há menos gente que o formato pede, os times ficam menores.
- **Quem espera:** os **últimos a chegar**. Goleiro a mais também espera; com *Distribuir*, joga na linha.
- **Faltou goleiro, com rodízio:** o time recebe um de linha a mais, se houver sobra, e quem chegou por último nele começa no gol (`Attendances.rotatingGoalkeeper`).
- **Custo:** desvio-padrão da força total em % da média (peso 1), posições com diferença maior que 1 (0,5 cada), proporção de duplas repetidas (2) e restrição quebrada (1000). Nos testes, com 12 a 35 pessoas, a diferença entre os times fica abaixo de 5%.
- **Variedade:** a tolerância é aplicada sobre o custo da melhor solução, com piso de 30. Sem o piso, um melhor custo perto de zero repetiria sempre os mesmos times.
- **Semente:** gerada no servidor, nunca enviada pelo app. `DrawLogs.parameters` guarda a entrada completa, então qualquer sorteio pode ser refeito e conferido.
- **Rascunho:** até publicar, pode sortear de novo (cada sorteio vira um `DrawLogs`) e o app não mostra o time de ninguém. Quem é marcado como falta ou desiste sai do time, e a força dele é recalculada.
- **Outros modos:** Aleatório e Ordem de chegada respeitam um goleiro por time e ignoram restrições e duplas. Capitães ficou para depois: a ação avisa para escolher outro modo.

**Como ficou (#31): rever, trocar, publicar e compartilhar**
- **Mesma tela nos dois apps:** `GameDay` saiu do app do jogador e foi para `app/common`. Os botões aparecem conforme `gameDayAccess`; no admin, a tela lê o `PlayerService` (modelo `player`).
- **Rascunho:** só quem pode sortear vê os times antes de publicar. Os outros não recebem esses dados nem pela API.
- **Troca:** tocar num jogador de cada time e confirmar em **Trocar**. Arrastar ficou de fora, porque no celular atrapalha a rolagem. Força e equilíbrio são recalculados no servidor.
- **Aviso para todos:** "Sorteio refeito N vezes por Fulano" conta também as **trocas manuais** (`DrawLogs.swapCount`), que mudam os times tanto quanto sortear de novo.
- **Publicar:** trava os times e **não tem volta**: não dá para sortear nem trocar depois. Só o atrasado ainda entra, por **Pôr num time**. Não publica sem times ou com um time que joga vazio.
- **Notificação** `TEAMS_PUBLISHED`: cada jogador recebe o nome do próprio time.
- **Onde aparece:** card "Times de hoje" na Início, seção "Times" no detalhe do jogo e a própria tela. A força média do time aparece para todos; a força de cada jogador, para ninguém.
- **WhatsApp:** texto com times, cores e goleiros (🧤), sem força, aberto em `wa.me` para a pessoa escolher a conversa.
- **Menu:** "Dia do jogo" só aparece no dia do jogo (`todaysGame()`, relido a cada 15 min e ao trocar de tela).

### 7.0.3 Artilharia e assistências (preenchidas pelos jogadores)

**Lançamento ("súmula colaborativa")**
- Depois do jogo, na mesma janela da votação (configurável), cada jogador abre **Pós-jogo → Meus gols** e lança seus gols: `StepInput` com a quantidade ou um gol por vez. Para cada gol, pode indicar **quem deu a assistência** (lista de jogadores do mesmo time no sorteio, com `Avatar`).
- A assistência **é creditada automaticamente** a quem foi indicado, que recebe uma notificação ("Fulano registrou uma assistência sua. Confirmar?").
- **Gol contra** (opcional): registrado sem artilheiro, só no placar.
- **Quem pode lançar** (configurável): só o próprio jogador (padrão), qualquer participante do jogo, ou só o organizador/admin. Convidados não têm login, então quem os trouxe ou o organizador lança por eles.
- **Validação** (configurável):
  - *Automática* (padrão): vale na hora; qualquer participante pode **contestar** em até 24h. Lançamento contestado vai para o organizador/admin decidir.
  - *Confirmação por outro jogador do mesmo time:* o gol fica pendente até um colega confirmar.
  - *Aprovação do admin.*
- **Limite de sanidade:** máximo de gols por jogador por jogo (padrão 15). Acima disso exige aprovação.
- Admin/organizador pode corrigir qualquer lançamento (fica no `AuditLog`).
- **Partidas e placares (opcional):** se ligado, o organizador registra as partidas da noite (Time A x Time B, placar) e cada gol pode ser ligado a uma partida, o que permite estatística de vitórias por jogador.

**Rankings (`Rankings.view.xml`, novo item do menu "Rankings")**
- **Pódio visual** (cards com `Avatar`, medalhas ouro/prata/bronze) + `SmartTable` completa com `SmartFilterBar` (período: mês, ano, **temporada** configurável, todos; tipo de evento).
- Abas: **Artilharia** (gols, média por jogo) · **Assistências** · **Participações em gol** (G+A) · **Craque da partida** (votos) · **Presença**.
- Critérios de desempate configuráveis (padrão: menos jogos, depois mais assistências).
- **Meus números** na Início: gols, assistências, jogos e posição no ranking da temporada (`GenericTile`s).
- **Fim de temporada** (opcional): o admin encerra a temporada e o app destaca os campeões (Chuteira de Ouro, Garçom, Craque da temporada), com o histórico guardado.
- `SmartChart` de evolução de gols por mês no perfil do jogador.

**Como ficou (#32): gols, assistências e contestação**
- **Regras em um lugar só:** `srv/lib/goals.js`. `goalRules` diz o que cada pessoa pode fazer com cada gol, e as ações e os botões usam a mesma resposta. Ações: `recordGoal` (um gol por vez), `removeGoal`, `confirmGoal`, `disputeGoal` e `correctGoal`. Leitura: `PostGames`, `PostGamePeople` e `GameGoals` (o `MyGoals` da seção 5.2, com os gols do jogo todo).
- **Janela:** a mesma da votação; encerrar a votação fecha também os gols. Com a votação desligada, vai do início do jogo até `votingWindowHours` depois. O admin lança e tira a qualquer momento depois do início.
- **Quem lança:** conforme `whoRecordsGoals`. Quem trouxe o convidado lança por ele; organizador do dia e admin lançam por qualquer um. Quem foi marcado como falta não marca nem dá assistência.
- **Assistência:** só do mesmo time publicado. Sem times publicados, vale qualquer participante.
- **Gol contra:** grava só o time. A tela não diz de quem foi nem quem lançou.
- **Validação:** com `TEAMMATE`, outro jogador do time confirma (não há aviso a cada gol, só o botão na lista). Acima de `maxGoalsPerGame`, o gol espera um admin em qualquer modo (`needsAdmin`). O que o admin lança já vale.
- **Contestação:** qualquer participante, menos quem marcou ou lançou, até `disputeHours` depois do lançamento e com motivo. O gol deixa de contar até a decisão. O nome de quem contestou só aparece para quem decide.
- **Decisão e correção:** admin ou organizador do dia, mas o organizador não decide gol em que está envolvido. Depois de decidido, o gol não pode ser contestado de novo. Antes e depois ficam no `AuditLog` (`CORRECT_GOAL`); tirar um gol também é registrado (`REMOVE_GOAL`).
- **Notificações:** `ASSIST_CREDITED`, `GOAL_REVIEW` (para quem decide) e `GOAL_UPDATED` (para os envolvidos).
- **Tela:** `PostGame` em `app/common`, a mesma nos dois apps. No do jogador, **Votação** e **Gols** são as abas de Pós-jogo, cada uma com sua rota.
- **O que conta:** só gol `VALID` entra na força do sorteio e nos rankings (#33). Partidas e placares (`trackMatches`) ficaram de fora.

**Como ficou (#33): rankings e "Meus números"**
- **Cálculo na leitura:** `srv/lib/rankings.js` responde a entidade virtual `PlayerService.Rankings`, em vez da view `PlayerStats` no banco. A regra de jogo iniciado, o desempate configurável e a posição empatada não cabem bem numa view, e um gol corrigido muda o ranking na hora.
- **Filtros:** quadro (aba), período (temporada, este mês, mês passado, este ano, ano passado, todos) e tipo de jogo, sempre por igualdade.
- **Temporada:** começa em `seasonStart`; sem ela, em 1º de janeiro do ano corrente.
- **O que conta:** só gol `VALID` e que não seja contra; craque só de votação encerrada; convidado não entra. Jogo é a partida que já começou, com presença confirmada e sem falta no check-in. Quem está zerado no quadro não aparece.
- **Presença:** ordena pelos jogos e depois pela % dos jogos para os quais foi chamado.
- **Desempate:** `rankingTiebreaker` aceita `FEWER_GAMES`, `MORE_GAMES`, `MORE_GOALS`, `MORE_ASSISTS` e `MORE_MVP`, separados por vírgula e validados ao salvar. Quem continua empatado divide a posição (1º, 1º, 3º).
- **Desligados:** sem `statsEnabled` somem os três quadros de gols; sem `votingEnabled` ou `mvpEnabled`, o do craque.
- **Meus números:** um card na Início com gols, assistências, jogos e posição na artilharia da temporada, em vez de quatro tiles (no celular, quatro tiles ocupariam a tela toda).
- **Ficaram de fora:** encerrar temporada com histórico de campeões e o gráfico de gols por mês no perfil, opcionais da issue. O período "Ano passado" mostra os campeões do ano anterior.

### 7.1 Anotações que alimentam os smart controls (exemplo)
```cds
annotate AdminService.Charges with @(
  UI.SelectionFields: [ player_ID, tipo_code, status_code, competencia ],
  UI.LineItem: [
    { Value: player.nomeCompleto, Label: 'Jogador' },
    { Value: descricao },
    { Value: vencimento },
    { Value: valor },
    { Value: status_code, Criticality: statusCriticality }
  ],
  UI.FieldGroup#Dados: { Data: [
    { Value: descricao }, { Value: tipo_code }, { Value: competencia },
    { Value: vencimento }, { Value: valor }, { Value: status_code }, { Value: motivoRejeicao }
  ]}
) {
  player @Common: { Text: player.nomeCompleto, TextArrangement: #TextOnly,
                    ValueList: { CollectionPath: 'Players', Parameters: [
                      { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: player_ID, ValueListProperty: 'ID' },
                      { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'nomeCompleto' } ] } };
  status @Common: { Text: status.name, TextArrangement: #TextOnly, ValueListWithFixedValues };
};
```

### 7.2 Exemplo de view (lista de pagamentos)
```xml
<mvc:View controllerName="futebol.admin.controller.Payments"
  xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m"
  xmlns:smartFilterBar="sap.ui.comp.smartfilterbar"
  xmlns:smartTable="sap.ui.comp.smarttable">
  <Page title="{i18n>paymentsTitle}">
    <smartFilterBar:SmartFilterBar id="sfbPayments" entitySet="Charges" persistencyKey="sfbPayments"/>
    <IconTabBar id="tabs" select=".onTabSelect">
      <items>
        <IconTabFilter key="INFORMADO" text="{i18n>awaitingApproval}"/>
        <IconTabFilter key="PENDENTE"  text="{i18n>pending}"/>
        <IconTabFilter key="VENCIDO"   text="{i18n>overdue}"/>
        <IconTabFilter key="APROVADO"  text="{i18n>approved}"/>
      </items>
    </IconTabBar>
    <smartTable:SmartTable id="stPayments" entitySet="Charges" smartFilterId="sfbPayments"
      tableType="ResponsiveTable" useVariantManagement="true" useExportToExcel="true"
      persistencyKey="stPayments" beforeRebindTable=".onBeforeRebind" enableAutoBinding="true">
      <smartTable:customToolbar>
        <OverflowToolbar>
          <ToolbarSpacer/>
          <Button text="{i18n>approve}" type="Accept" press=".onApprove"/>
          <Button text="{i18n>reject}"  type="Reject" press=".onReject"/>
        </OverflowToolbar>
      </smartTable:customToolbar>
      <Table mode="MultiSelect" growing="true"/>
    </smartTable:SmartTable>
  </Page>
</mvc:View>
```

---

## 8. Funcionalidades extras propostas

Priorizadas por valor x esforço:

**Fase 1 (MVP+, alto valor, baixo esforço)**
1. **Lista de espera automática** com vagas separadas para goleiro e linha, promoção automática e notificação.
2. ~~Mensalista x avulso~~ e **convidados**: incorporados ao escopo principal (decisões 4 e 7).
3. **Geração automática de mensalidades** + lembretes de vencimento.
4. **Adicionar ao calendário (.ics)** e **compartilhar no WhatsApp**.
5. **Craque da partida** na votação e ranking mensal.
6. **Caixa do grupo** (despesas x arrecadação) com saldo visível para os jogadores (transparência).

**Fase 2**
7. ~~Sorteio de times~~: incorporado ao escopo (seção 7.0.2).
8. ~~Artilharia e assistências~~: incorporadas ao escopo (seção 7.0.3). Extras futuros: sequência de jogos, estatística de goleiro (gols sofridos), vitórias por jogador.
9. **Check-in no dia e controle de faltas**: já previsto como parâmetros na Central de Configurações (desligados por padrão).
10. **Prestação de contas do churrasco**: custo real x arrecadado, rateio de sobra/falta.
11. **PWA + Web Push**.

**Fase 3**
12. **PIX dinâmico com PSP** (baixa automática via webhook).
14. **Aniversariantes do mês** no painel; **regras do grupo** (página fixa).
15. **Exportação** (Excel pela SmartTable, já nativo com `useExportToExcel`) e relatório mensal por e-mail para os admins.

---

## 9. Repositório, CI/CD e deploy no Render

### 9.1 Estrutura do repositório (`github.com/<usuario>/futebol-terca`)
```
futebol-terca/
├─ app/
│  ├─ common/                    # BaseController, formatter, auth guard, css, i18n compartilhado
│  ├─ player/                    # app freestyle do jogador
│  │  └─ webapp/
│  │     ├─ Component.js  manifest.json  index.html
│  │     ├─ controller/          # App, Login, ForgotPassword, ResetPassword, AcceptInvite,
│  │     │                       # Home, Agenda, EventDetail, Voting, Charges, ChargeDetail,
│  │     │                       # Notifications, Profile
│  │     ├─ view/                # *.view.xml (smart controls)
│  │     ├─ fragment/            # dialogs (troca de senha, churrasco, rejeição...)
│  │     ├─ model/ formatter.js models.js
│  │     └─ i18n/
│  └─ admin/                     # app freestyle do administrador (mesma estrutura)
│     └─ webapp/ ...             # Dashboard, Players, PlayerDetail, Events, EventDetail,
│                                # Payments, PaymentDetail, Cashflow, Settings, Audit
├─ db/
│  ├─ schema.cds
│  ├─ views.cds
│  └─ (sem pasta data/: opções em enum, padrões em default, seed em código — seção 4.0)
├─ srv/
│  ├─ auth-service.cds|.js
│  ├─ player-service.cds|.js
│  ├─ admin-service.cds|.js
│  ├─ jobs-service.cds|.js
│  ├─ annotations/           # anotações UI por app
│  ├─ lib/ auth.js  pix.js  mailer.js  ics.js  cpf.js  draw.js
│  └─ server.js              # bootstrap: helmet, rate-limit, cookie-parser, rotas /pix/qrcode
├─ test/                     # jest + cds.test
├─ .github/workflows/
│  ├─ ci.yml                 # lint + testes em todo PR
│  ├─ jobs.yml               # cron de hora em hora → /jobs/tick
│  ├─ backup.yml             # pg_dump diário criptografado
│  └─ rotate-db.yml          # renovação do Render Postgres Free
├─ render.yaml               # Blueprint (web service + postgres)
├─ .env.example
├─ package.json
└─ README.md
```

### 9.2 Dependências principais
`@sap/cds`, `@cap-js/postgres`, `@cap-js/sqlite` (dev), `@cap-js-community/odata-v2-adapter`, `express`, `bcryptjs`, `jsonwebtoken`, `cookie-parser`, `helmet`, `express-rate-limit`, `qrcode`, cliente do provedor de e-mail. Dev: `@sap/cds-dk`, `@ui5/cli` (build/minificação dos apps), `@sap/eslint-plugin-ui5-jsdocs`, `jest`, `eslint`. UI5 carregado da CDN (`https://ui5.sap.com/<versão>/resources/sap-ui-core.js`) com as bibliotecas `sap.m`, `sap.ui.comp`, `sap.tnt`, `sap.uxap`, `sap.f`, `sap.ui.layout`, `sap.suite.ui.microchart` (opcional) e o tema `sap_horizon`.

### 9.3 Configuração CDS (trecho do `package.json`)
```json
"cds": {
  "requires": {
    "auth": { "kind": "custom", "impl": "srv/lib/auth.js" },
    "db": { "kind": "sqlite", "credentials": { "url": ":memory:" } },
    "[production]": {
      "db": { "kind": "postgres", "schema_evolution": "auto" }
    }
  },
  "protocols": { "odata-v2": { "path": "/odata/v2" } }
}
```
No Render, as credenciais do Postgres entram por variáveis de ambiente (`CDS_REQUIRES_DB_CREDENTIALS_HOST`, `_PORT`, `_USER`, `_PASSWORD`, `_DATABASE`) ou fazendo o parse de `DATABASE_URL` em `server.js`. Use a **Internal Database URL** (mesma região, sem tráfego externo).

### 9.4 `render.yaml` (Blueprint)
```yaml
databases:
  - name: futebol-db          # renovado a cada ~25 dias (seção 9.5)
    databaseName: futebol
    plan: free
services:
  - type: web
    name: futebol-terca
    runtime: node
    plan: free
    buildCommand: npm ci && npx cds build --production
    startCommand: npx cds-deploy && npx cds-serve   # deploy do schema + start
    healthCheckPath: /health
    envVars:
      - key: NODE_ENV
        value: production
      - key: DATABASE_URL       # atualizada pelo workflow de renovação; usar a Internal URL
        sync: false
      - key: JWT_SECRET
        generateValue: true
      - key: JOB_SECRET
        generateValue: true
      - key: MAIL_PROVIDER
        value: gmail
      - key: GMAIL_CLIENT_ID
        sync: false
      - key: GMAIL_CLIENT_SECRET
        sync: false
      - key: GMAIL_REFRESH_TOKEN
        sync: false
      - key: MAIL_FROM
        sync: false
      - key: APP_BASE_URL
        sync: false
```

### 9.5 Plano gratuito: limites e como contornar
| Limite do plano gratuito | Impacto | Solução |
|---|---|---|
| Web Service dorme após 15 min sem tráfego, ~1 min para acordar | Primeiro acesso lento | Keep-alive (seção 3.6) + skeletons/busy indicator na UI |
| 750 h/mês de instância gratuita por workspace | Um serviço 24h usa ~744 h | Manter **um único** serviço gratuito no workspace |
| SMTP bloqueado | Sem `nodemailer` via SMTP | Gmail API / Brevo via HTTPS (seção 3.3) |
| Sistema de arquivos efêmero | Uploads em disco somem a cada deploy/restart | Comprovantes e fotos ficam **no Postgres** (`LargeBinary`) |
| **Render Postgres Free expira 30 dias após a criação** (14 dias de carência, depois os dados são apagados), 1 GB, sem backup, um banco free por workspace | Perda de dados se a renovação não for feita | **Rotina de renovação do banco** (abaixo) + backup diário |
| Armazenamento pequeno | Comprovantes podem encher o banco | Redimensionar imagem no navegador antes do upload (~200 KB), PDF até 1 MB, apagar comprovantes de cobranças aprovadas há mais de 6 meses |

**Rotina de renovação do Render Postgres Free (decisão: manter o banco no Render)**

Como só pode existir **um** banco free ativo por workspace, a troca é sequencial e tem alguns minutos de indisponibilidade. Por isso deve rodar de madrugada, longe de terça.

1. **Aviso:** a partir do dia 20 de vida do banco, o app do admin mostra o banner "Banco expira em X dias. Renovar agora". O job `tick` também envia e-mail aos admins nos dias 20, 23 e 25. A data de criação do banco fica em `Settings.dbCriadoEm`.
2. **Workflow `rotate-db.yml`** (GitHub Actions, disparo manual `workflow_dispatch` ou agendado a cada 25 dias), usando a **API REST do Render** (`RENDER_API_KEY` nos secrets; conferir os endpoints atuais na documentação da API):
   1. Coloca o app em **modo manutenção** (variável `MAINTENANCE=true` → o backend responde 503 com uma página amigável).
   2. `pg_dump -Fc` do banco atual pela **External URL** e verifica o arquivo (`pg_restore --list`).
   3. Guarda o dump criptografado (GPG) como artifact. É o mesmo formato do backup diário.
   4. Exclui o banco antigo e cria um novo banco free (mesma região do Web Service).
   5. Espera o status *available*, roda `pg_restore` e confere a contagem de linhas das tabelas principais contra o dump.
   6. Atualiza `DATABASE_URL` do Web Service com a **Internal URL** do banco novo, grava `dbCriadoEm`, tira o modo manutenção e dispara um deploy.
   7. Em caso de falha depois da exclusão, o workflow para e mantém o dump. A restauração manual fica documentada no `README` (runbook).
3. **Tempo estimado:** 5 a 10 minutos de indisponibilidade com o volume deste app.
4. **Alternativa simples:** fazer os mesmos passos à mão pelo painel do Render, seguindo o runbook (~15 min por mês).
5. **Saída futura:** se a renovação incomodar, o upgrade do banco para o plano pago mais barato (~US$ 6/mês) mantém os mesmos dados, sem migração.

**Backup (grátis):** workflow `backup.yml` no GitHub Actions rodando `pg_dump` diário, **criptografado com GPG** (o dump tem CPF e dados pessoais) e guardado como artifact (retenção de 30 dias) ou num repositório privado.

**Como ficou (#37): backup e renovação**
- **Um script só**, `scripts/render-db.js` (`backup`, `prepare`, `swap`, `resume`, `restore`), usado pelos dois workflows e na restauração manual. As ferramentas do Postgres rodam pela imagem Docker da **mesma versão** do banco.
- **O backup é testado sempre:** cada dump é restaurado num Postgres descartável. Na renovação, as contagens de **todas** as tabelas são comparadas antes de apagar e de novo no banco novo.
- **Ponto sem volta:** o estado é gravado como "apagado" antes do pedido de exclusão. Falha antes dele religa o app com o banco antigo; falha depois mantém a manutenção, e o caminho é `restore`.
- **Sem secret com a URL do banco:** ela muda a cada renovação, então o script pergunta à API do Render. Secrets: `RENDER_API_KEY` e `BACKUP_PASSPHRASE` (mínimo de 20 caracteres, porque o repositório é público).
- **Agendamento opcional:** em vez de "a cada 25 dias" fixo, confere todo dia a idade do banco (a partir do 22º dia, sem segunda, terça e quarta; do 27º em diante, qualquer dia) e só com a variável `AUTO_ROTATE_DB=true`.
- **Manutenção:** com `MAINTENANCE=true`, o `srv/start.js` nem carrega o CAP. `/health` responde 200 para o Render aceitar o deploy; o resto, 503.
- `DB_LIFETIME_DAYS` (padrão 30) ajusta a validade; `0` desliga os avisos num plano pago.

**Quando vale pagar:** se a espera para acordar incomodar o grupo, o Web Service pago de US$ 7/mês resolve, e ainda libera SMTP.
- Ambientes: `main` → produção (auto-deploy); PRs → Preview Environments (opcional).

### 9.6 CI (GitHub Actions)
- `ci.yml`: `npm ci` → `eslint` → `cds compile` → `jest` (com SQLite em memória) → `ui5 build` dos dois apps em todo PR; branch protection na `main`.
- `jobs.yml`: `schedule: '0 * * * *'` → `curl -X POST -H "X-Job-Secret: ${{ secrets.JOB_SECRET }}" $APP_URL/jobs/tick`.
- `backup.yml`: diário, `pg_dump` + GPG → artifact.
- `rotate-db.yml`: renovação do banco (seção 9.5).

---

## 10. Requisitos não funcionais, segurança, roadmap e riscos

### 10.1 Não funcionais
- Responsivo: `ResponsiveTable` nas SmartTables, `SmartForm` com `ColumnLayout`, densidade *cozy* no celular e *compact* no desktop (`sap.ui.Device`). Testar em celular, que é o uso principal.
- Idioma pt-BR (i18n), moeda BRL, fuso `America/Sao_Paulo` (armazenar em UTC).
- Tempo de resposta < 1 s nas listas com até 50 jogadores.
- Backup diário criptografado via GitHub Actions (seção 9.5).

### 10.2 Segurança e LGPD
- CPF e data de nascimento são dados pessoais: exibição mascarada, acesso completo só para admin, finalidade declarada (identificação e recuperação de senha), aceite no primeiro acesso, opção de exclusão/anonimização do jogador inativo.
- Senhas com bcrypt (custo 12); tokens de convite/reset armazenados como hash.
- Comprovantes visíveis só para o dono e para admins.
- HTTPS (nativo no Render), cookies `Secure`, `helmet`, rate limit, auditoria de ações de admin.
- **Política de privacidade pública** em `/privacidade` (`app/common/privacidade.html`, estática, sem login e sem script): quais dados, finalidade, base legal, quem vê, terceiros (Render, Gmail, GitHub, CDN do UI5), retenção e como exercer os direitos pelo app. O login, o cadastro e o convite têm o link, e o Google exige esse endereço para publicar o app OAuth do e-mail (#7). Ao mudar o texto, atualizar a data no topo.

### 10.3 Roadmap sugerido
| Sprint | Entregas |
|---|---|
| 1 | Repo, CI, modelo de dados, AuthService (login, convite, reset), esqueleto dos dois apps freestyle (router, ToolPage, BaseController, guard), deploy Render |
| 2 | Admin: jogadores, eventos, configurações, PIX; Jogador: home, agenda/confirmação, churrasco |
| 3 | Financeiro (BR Code, QR, comprovante, aprovação), mensalidades automáticas, e-mails |
| 4 | Votação + rating, notificações no app, painel admin |
| 5 | Extras da Fase 1, testes de ponta a ponta, piloto com o grupo |

**Como ficou (#38): piloto**
- Roteiro, mensagens prontas e acompanhamento em [piloto.md](piloto.md).
- **Adoção** (`srv/lib/adoption.js`, card "Uso do app" no Painel): últimas 4 semanas, de segunda a domingo. Resposta só conta quando o próprio jogador confirmou ou recusou no app (`Attendances.answeredInApp`); quem o admin incluiu à mão não conta. Vale a partir desta versão.
- **Retorno:** menu do avatar → "Problema ou ideia" (`sendFeedback`) grava em `Feedbacks`, com a tela e o aparelho, e avisa os admins. Fica no Painel até ser marcado como resolvido. Limite de 10 por dia por jogador.

### 10.4 Riscos
| Risco | Mitigação |
|---|---|
| `sap.ui.comp` (smart controls) sem evolução pela SAP | Biblioteca estável e suportada; anotações CDS reaproveitáveis numa futura migração para `sap.ui.mdc` (decisão D1) |
| Mais código de UI que no Fiori Elements (controllers, rotas, edição) | `BaseController` e utilitários comuns em `app/common`; padrões fixos da seção 6.0 |
| Smart controls dependem de anotações bem feitas | Arquivo de anotações por entidade em `srv/annotations/`, revisado junto com cada view |
| Mistura de smart controls com controles visuais deixar a interface inconsistente | Catálogo fechado da seção 6.0.1; tema único Horizon com CSS de marca em `app/common` |
| `sap.suite.ui.microchart` é biblioteca adicional | Opcional; `ProgressIndicator` (sap.m) cobre o caso de vagas |
| Aprovação manual de PIX vira gargalo | Aprovação em lote; Fase 3 com PSP e webhook |
| Hibernação do Web Service gratuito | Keep-alive; plano de US$ 7/mês se incomodar |
| Expiração do Render Postgres Free (30 dias) | Workflow `rotate-db.yml`, avisos a partir do dia 20, backup diário criptografado, runbook de restauração; upgrade para o plano pago como saída |
| Refresh token do Gmail revogado/expirado | App OAuth publicado "Em produção"; alerta no log/admin se o envio falhar; plano B Brevo por variável de ambiente |
| E-mails caindo no spam | Envio pela API do próprio Gmail; pedir aos jogadores que marquem como "não é spam" no primeiro convite |
| Convidados lotando vagas | Limite por jogador e prioridade dos jogadores do grupo até o prazo |
| Baixa adesão à votação | Lembrete por notificação, badge no menu, janela curta (48h) |

---

## 11. Multi-grupo (v1.6)

Decidido em 21/12/2026: o app deixa de ser de um grupo só e abre para outros grupos, com a ideia de publicar na App Store e na Play Store depois (PWA, Android e iOS com Capacitor, em épico próprio).

### 11.1 Decisões
| # | Decisão | Por quê |
|---|---|---|
| M1 | **Uma conta por pessoa, membro de vários grupos.** O login é da conta; nota, financeiro, faltas e o papel de admin são do membro (por grupo). O jogador troca de grupo dentro do app. | Quem joga a pelada de terça e a de quinta usa um e-mail só. |
| M2 | **Qualquer pessoa cria um grupo** e vira o admin dele, sem aprovação. | É o que as lojas esperam, e o app cresce sem depender de ninguém. |
| M3 | **Banco único, com a coluna `group_ID` em toda tabela de dados do grupo**, inclusive nas filhas (presenças, votos, gols...). O filtro pelo grupo atual é **automático**, na camada de banco (seção 11.3), e não escrito à mão em cada consulta. | O multitenancy do CAP (`cds-mtxs`) não atende Postgres nem uma conta em vários grupos. Filtro manual em ~220 consultas teria esquecimento, e um esquecimento vaza dados de outro grupo. |
| M4 | **`Players` continua sendo o jogador dentro do grupo (o membro)**, e nasce `Accounts` para o login. Nome, apelido, e-mail, CPF, nascimento, telefone e foto ficam na conta e têm uma **cópia de leitura** no membro, atualizada pela conta. | O código (cobranças, presenças, votos, rankings) aponta para `Players`; com a cópia, ele segue igual. A conta é a fonte da verdade. |
| M5 | **Segurança do login passa a ser do app, não do grupo:** tentativas, bloqueio, validade do link de senha, duração da sessão e tamanho mínimo da senha saem da Central de Configurações e viram constantes (`srv/lib/account-policy.js`). | O login acontece antes de existir um grupo, e uma conta em dois grupos não pode ter duas regras. |
| M6 | **Admin do grupo não mexe na conta de ninguém:** não muda e-mail, CPF nem nascimento de uma conta já ativa, e a "senha temporária" só vale para a conta que só está no grupo dele. Nos demais casos, sai o e-mail de redefinição para o e-mail da conta. | Sem isso, o admin de um grupo poderia tomar a conta que a pessoa usa em outros grupos. |

### 11.2 Modelo de dados
- **`Groups`**: nome, `createdBy` (conta), status (`ACTIVE`, `DELETED`). As configurações do grupo continuam em `Settings`, agora com uma linha por grupo (chave `group_ID`).
- **`Accounts`**: e-mail (único), CPF (único), nome, apelido, nascimento, telefone, foto, `passwordHash`, `mustChangePassword`, tentativas, bloqueio, `sessionsValidAfter`, aceite da LGPD, `emailVerifiedAt` e `lastGroup` (o grupo que abre no próximo login).
- **`Players`** (membro): `account` e `group`, mais o que já tinha de grupo (tipo, status, admin, nota, faltas, posição, aceite dos termos do grupo). Únicos: (`group`, `account`) e (`group`, `email`).
- **Por grupo:** `Settings`, `NotificationRules` e `EmailTemplates` (chave com o grupo), `JobRuns` (chave job + grupo), `PixKeys`, `EventTypes`, `Events` e todas as filhas, `Charges`, `Expenses`, `Guests`, `DrawConstraints`, `Notifications`, `Feedbacks`, `AuditLog`, `Invitations`. As views (`CashflowRows`, `Balance`, `GameRatingRows`, `LastMatch`...) levam o `group_ID`.
- **Do app (sem grupo):** `Accounts`, `PasswordResets` (da conta), `EmailOutbox` e `SystemInfo` (data de criação do banco, que saiu de `Settings`).

### 11.3 Isolamento entre grupos
- `srv/lib/group-scope.js` registra um handler `before('*')` no `cds.db`. Em toda entidade que tem o elemento `group`:
  - **leitura, atualização e exclusão** ganham `where group_ID = <grupo atual>`;
  - **inclusão** recebe o `group_ID` do grupo atual, e é recusada se vier com outro grupo.
- O **grupo atual** fica em `cds.context.group`: a sessão preenche nas requests (seção 11.4), e os jobs preenchem a cada grupo (`forGroup(groupId, fn)`).
- **Falha fechada:** request de usuário sem grupo que toque dado de grupo dá erro (500), nunca "todos os grupos". Código de sistema que precisa de vários grupos (lista "meus grupos", tick dos jobs, seed) usa `allGroups(fn)` de forma explícita.
- **Teste de isolamento** (`test/group-isolation.test.js`): dois grupos, e cada leitura, ação e download do grupo B pelo ID, feito por quem só é do grupo A, responde 404.

### 11.4 Sessão
- JWT: `sub` = conta, `gid` = grupo atual. A cada request, o middleware confere a conta (`sessionsValidAfter`) e o membro ativo daquele grupo. Então `req.user.id` = **ID do membro** (o mesmo de antes), `req.user.attr` = `{ account, group }`, e os papéis `Player` e `Admin` vêm do membro.
- Conta sem grupo (acabou de se cadastrar) ou com `gid` de um grupo de que saiu: papel `Account` apenas. Ela só usa o `AccountService`: criar grupo, aceitar convite, listar os grupos, trocar de grupo, perfil e excluir a conta.
- **Trocar de grupo** (`AccountService.switchGroup`): confere o membro ativo, regrava o cookie com o novo `gid` e guarda o grupo em `Accounts.lastGroup`.
- **Como ficou (#49):**
  - Login (`AuthService.login`) pela conta; a sessão abre no `lastGroup` se a conta ainda é membro ativo dele, senão no primeiro grupo em que entrou. `LoginResult.hasGroup = false` quando não há nenhum.
  - **Inativar tira a pessoa do grupo, não a conta:** quem foi inativado no único grupo ainda entra (como conta, sem grupo) e ainda recupera a senha; só não vê nada do grupo.
  - **Convite para e-mail que já tem conta:** o aceite pede a senha da conta (não cria outra) e só liga o membro à conta. A tela própria para isso, dentro do app, é do #51.
  - `/auth/me` traz `accountId`, `hasGroup`, `groupId` e `groupName`; `AccountService` (`/odata/v4/account`) tem `myGroups()` e `switchGroup(groupId)`.
  - Apelido, telefone e foto mudados no perfil gravam na conta e em todos os membros dela (`srv/lib/accounts.js`). A foto fica na conta; cada membro tem o próprio endereço (`/players/<membro>/photo`), que só abre no grupo dele.
  - Regras do login, agora do app (`srv/lib/account-policy.js`): 5 tentativas, bloqueio de 15 min, link de senha de 30 min, sessão de 7 dias e senha de pelo menos 8 caracteres. Saíram da Central de Configurações; a validade do convite continua lá, porque o convite é do grupo.

### 11.5 Fluxos novos
- **Criar conta** (tela pública): nome, e-mail, CPF, nascimento, senha e aceite dos termos do app. A conta só entra depois de confirmar o e-mail pelo link (`emailVerifiedAt`), para ninguém ocupar o e-mail de outra pessoa.
- **Criar grupo:** nome, dia e hora do jogo e fuso. Cria `Groups`, a linha de `Settings` com os padrões, os tipos de evento padrão, as regras de aviso e os modelos de e-mail, e o membro admin de quem criou.
- **Convite:** o admin convida pelo e-mail. Se já existe conta com esse e-mail, o convite aparece para ela no app (e por e-mail) e aceitar só cria o membro. Se não existe, o link do e-mail cria a conta (fluxo atual) e o membro.
- **Como ficou (#51):**
  - Convite para o e-mail de quem já tem conta: o e-mail sai igual, e o convite também aparece no app: em "Criar grupo" (conta sem grupo) ou num aviso ao abrir o app, uma vez por aba (`AccountService.myInvitations` e `joinGroup`). Aceitar liga o membro convidado à conta, que passa a mostrar os dados da conta (não os digitados pelo admin), e troca a sessão para o grupo.
  - O link do convite pergunta antes (`AuthService.invitationInfo`, por POST para o token não ir na URL): com conta, a tela pede só a senha dela; sem conta, cria a senha como antes.
  - Admin (M6): e-mail, CPF e nascimento de quem tem conta ficam só leitura (tela, por `Common.FieldControl`, e servidor, 403). Nome, apelido e telefone: editáveis se a conta está só neste grupo, e a mudança vai para a conta; senão, só leitura.
  - "Redefinir senha" do admin: conta só neste grupo recebe a senha temporária, como antes; conta também em outro grupo recebe por e-mail o link de criar senha nova (`SEND_PASSWORD_RESET` no histórico), e a senha atual vale até ela usar o link.
- **Sair do grupo** e **excluir a conta** (exigência das duas lojas): excluir anonimiza a conta e os membros ("Jogador removido"), apaga foto e comprovantes, e mantém os valores do caixa dos grupos. O último admin de um grupo com outros membros precisa passar o admin antes de sair.
- **Marca:** login, cadastro e e-mails de conta usam a marca do app; dentro do app vale a marca do grupo (nome, cor e logo da Central de Configurações).
- **Jobs (#36):** o tick roda cada job para cada grupo ativo, com `forGroup`. O aviso de expiração do banco vai para quem administra o app (`SystemInfo`), não para os admins de cada grupo.

- **Como ficou (#52 a #54):**
  - **Meus grupos** (menu do avatar, nos dois apps): os grupos da conta, com o papel em cada um e o atual, os convites pendentes e "Criar grupo". Trocar recarrega o app no outro grupo, com a marca dele.
  - **Um nome só por grupo:** o nome da Central de Configurações é o de "Meus grupos" e dos convites; "restaurar padrões" não renomeia o grupo.
  - **Aviso de expiração do banco:** vai para quem administra o app, a conta com o e-mail de `APP_OWNER_EMAIL` (no grupo em que ela é admin), que também é a única a ver o banner do painel. Sem a variável, ou se o e-mail não é admin de nenhum grupo, vale o de antes: os admins do primeiro grupo.
  - **Sair do grupo** (perfil): o membro fica inativo, e o histórico e o caixa continuam. O único admin de um grupo com outros membros ativos precisa passar o admin antes. Grupo sem nenhum membro ativo passa a `DELETED` (some de "Meus grupos" e dos jobs).
  - **Excluir a conta** (perfil, e "Criar grupo" para conta sem grupo): pede a senha; a mesma regra do último admin vale para todos os grupos da conta, antes de mudar qualquer coisa. Conta e membros viram "Conta excluída" e "Jogador removido" (e-mail e CPF trocados por valores que não identificam, o que libera os dois para um cadastro novo); apaga foto, comprovantes, notificações, convites, links pendentes e e-mails ainda na fila; as sessões abertas caem. Os valores do caixa e o histórico (presenças, gols, votos) ficam sem o nome. O admin não reativa nem renomeia quem excluiu a conta. O histórico de auditoria fica como está (registro do grupo).

- **Como ficou (#55):** a própria pessoa corrige os dados da conta no perfil, sempre com a senha. Nome, nascimento e CPF mudam na hora (CPF válido e que não seja de outra conta). O e-mail só muda depois do link enviado ao e-mail novo (24 h; `EmailVerifications.newEmail`); se o e-mail novo já for de outra conta, a resposta é a mesma e nada é enviado. Depois da troca de e-mail, as outras sessões caem. Toda mudança vale em todos os grupos, fica no histórico de cada grupo (`UPDATE_ACCOUNT`, CPF mascarado) e gera um aviso no e-mail da conta (o antigo, na troca de e-mail). Recuperar a conta de quem perdeu o e-mail e a senha fica com o suporte de quem administra o app.

### 11.6 Fora deste épico
- PWA, Play Store (TWA ou Capacitor) e App Store (Capacitor): épico próprio, depois deste.
- Cobrar os grupos pelo uso do app (planos, assinatura nas lojas).
- Render no plano pago: necessário antes de abrir para outros grupos (seção 9.5), decisão do dono do repositório.

---

### Fontes
- [Chega+ na App Store](https://apps.apple.com/BR/app/id1084859198) · [Chega+ (resumo da listagem e avaliações)](https://mwm.ai/pt/apps/chega/1084859198)
- [Pelada+](https://apps.apple.com/vg/app/pelada/id1637292238) · [FutMatch](https://apps.apple.com/us/app/futmatch/id6754748640) · [Futebol Society](https://mwm.ai/apps/futebol-society/6743960382) · [Sorteio de Times – Futebol](https://apps.apple.com/us/app/-/id6478060840) · [Futbora (TabNews)](https://www.tabnews.com.br/YuryVidal/pitch-futbora-seu-futebol-organizado-2022)
- [CAP – Using PostgreSQL](https://cap.cloud.sap/docs/guides/databases/postgres)
