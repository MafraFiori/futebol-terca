# futebol-terca
App para organizar o futebol de terça (SAP CAP + UI5 freestyle)

## Rodar localmente

```sh
npm ci
cp .env.example .env   # e ajuste JWT_SECRET
npx cds watch
```

- App do jogador: http://localhost:4004/player/
- App do administrador: http://localhost:4004/admin/
- Login de desenvolvimento: `DEV_ADMIN_EMAIL` / `DEV_ADMIN_PASSWORD` do `.env`
- A página http://localhost:4004/ lista os serviços OData (só em desenvolvimento; em produção ela abre o app do jogador).

Os apps carregam o UI5 1.148 da CDN da SAP, então precisam de internet. O código comum aos dois apps fica em `app/common` (BaseComponent, BaseController, guard de rotas, tema).

## Deploy no Render

O `render.yaml` (Blueprint) cria o banco Postgres e o Web Service, os dois no plano gratuito e na região Virgínia, e publica a cada push na `main`.

**Primeira vez**
1. Crie uma conta em https://render.com (entrar com o GitHub é o mais simples) e dê acesso ao repositório `futebol-terca`.
2. **New → Blueprint** → escolha o repositório. O Render lê o `render.yaml` e mostra o banco `futebol-db` e o serviço `futebol-terca`.
3. Preencha as variáveis marcadas como "sync: false":
   - `APP_BASE_URL`: o endereço do serviço, `https://futebol-terca.onrender.com` (confirme o nome final depois do primeiro deploy e ajuste se for diferente).
   - `MAIL_FROM` e `GMAIL_*`: veja "E-mail pela API do Gmail" abaixo. Dá para deixar em branco no começo: o app funciona, só não envia e-mail.
   - `JWT_SECRET`, `JOB_SECRET` e `DATABASE_URL` são preenchidos pelo Render.
4. **Apply**. O primeiro deploy leva alguns minutos: `npm ci`, build dos apps UI5, criação das tabelas e start.
5. Abra a URL do serviço: `/` leva ao app do jogador e `/health` deve responder `{"status":"ok"}`.

**Primeiro admin:** em produção não existe o admin de desenvolvimento. Até a tela de cadastro de jogadores (#12, #13), crie o primeiro admin direto no banco (Render → futebol-db → Connect → PSQL Command):
```sql
-- gere o hash localmente: node -e "require('bcryptjs').hash('SUA-SENHA',12).then(console.log)"
insert into futebol_Players (ID, fullName, email, cpf, birthDate, status, isAdmin, passwordHash, mustChangePassword, loginAttempts)
values (gen_random_uuid(), 'Seu Nome', 'seu@email.com', '00000000000', '1990-01-01', 'ACTIVE', true, '<hash>', false, 0);
```

**Manter acordado (opcional):** o serviço gratuito dorme depois de 15 min sem uso e leva ~1 min para acordar. Um ping em `https://<seu-serviço>.onrender.com/health` a cada 14 min (cron-job.org ou UptimeRobot, gratuitos) evita a espera. Sempre ligado, ele usa ~744 h das 750 h gratuitas do mês, então mantenha só este serviço gratuito no workspace.

**Limites do plano gratuito** (seção 9.5 da especificação): o banco **expira 30 dias depois de criado** (a data fica em `Settings.dbCreatedAt`; a renovação é a #37), o disco do serviço é apagado a cada deploy e o SMTP é bloqueado (por isso o e-mail sai pela API do Gmail).

**Como o start funciona:** `npm run start:prod` (`srv/start.js`) converte a `DATABASE_URL` nas credenciais do CAP, atualiza o schema do banco (`schema_evolution: auto`) e sobe o servidor. Se o schema falhar, o servidor não sobe e o deploy anterior continua no ar.

## E-mail pela API do Gmail

Em desenvolvimento, `MAIL_PROVIDER=console` só mostra os e-mails no log. Para enviar de verdade (produção), configure uma vez a conta Gmail do grupo:

1. No [Google Cloud Console](https://console.cloud.google.com/), entre com a conta do grupo e crie um projeto.
2. **APIs e serviços → Biblioteca:** ative a **Gmail API**.
3. **Tela de consentimento OAuth:** tipo *Externo*, com a própria conta do grupo como usuária de teste. Depois clique em **Publicar app** para ficar *Em produção*. Em *Teste*, o refresh token expira em 7 dias.
4. **Credenciais → Criar credenciais → ID do cliente OAuth:** tipo *Aplicativo da Web*, com o URI de redirecionamento `https://developers.google.com/oauthplayground`. Guarde o *client ID* e o *client secret*.
5. No [OAuth Playground](https://developers.google.com/oauthplayground): na engrenagem, marque *Use your own OAuth credentials* e cole o ID e o segredo. Autorize o escopo `https://www.googleapis.com/auth/gmail.send` com a conta do grupo e clique em *Exchange authorization code for tokens*. Copie o **refresh token**.
6. No Render (ou no `.env` para testar localmente): `MAIL_PROVIDER=gmail`, `MAIL_FROM`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` e `GMAIL_REFRESH_TOKEN`.

Se aparecer `invalid_grant` no log, o refresh token foi revogado ou expirou: repita o passo 5. Plano B: `MAIL_PROVIDER=brevo` com `BREVO_API_KEY` e o mesmo `MAIL_FROM` verificado como remetente na Brevo.

## Jobs de hora em hora

O workflow [jobs.yml](.github/workflows/jobs.yml) chama `POST /jobs/tick` a cada hora, e o servidor decide o que rodar (criar jogos, lembretes, votação, mensalidades). O que cada job faz está na seção 3.6 da [especificação](docs/especificacao.md).

Para ligar, depois do deploy:

1. No Render, abra o serviço → **Environment** e copie o valor de `JOB_SECRET`.
2. No GitHub, em **Settings → Secrets and variables → Actions**, crie os secrets `JOB_SECRET` (o valor copiado) e `APP_URL` (o endereço do app, ex.: `https://futebol-terca.onrender.com`).
3. Em **Actions → Jobs → Run workflow**, rode uma vez. A resposta esperada é `{"ran":[...],"failed":[]}`.

O GitHub só roda o agendamento na branch `main` e o desliga depois de 60 dias sem atividade no repositório.

Para testar no computador, com `JOB_SECRET=teste` no `.env`:

```bash
curl -X POST -H "X-Job-Secret: teste" http://localhost:4004/jobs/tick
```
