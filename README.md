# futebol-terca
**Dez ou Dois**: app para organizar a pelada do seu grupo (SAP CAP + UI5 freestyle)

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
   - `APP_OWNER_EMAIL`: o seu e-mail (o da conta que é admin do grupo). Só você recebe o aviso de que o banco gratuito vai expirar e vê o banner no painel; os admins de outros grupos, não.
   - `MAIL_FROM` e `GMAIL_*`: veja "E-mail pela API do Gmail" abaixo. Dá para deixar em branco no começo: o app funciona, só não envia e-mail.
   - `JWT_SECRET`, `JOB_SECRET` e `DATABASE_URL` são preenchidos pelo Render.
4. **Apply**. O primeiro deploy leva alguns minutos: `npm ci`, build dos apps UI5, criação das tabelas e start.
5. Abra a URL do serviço: `/` leva ao app do jogador e `/health` deve responder `{"status":"ok"}`.

**Primeiro admin:** em produção não existe o admin de desenvolvimento, e não precisa de SQL: abra `https://<seu-serviço>.onrender.com/player/`, toque em **Criar conta**, confirme o e-mail pelo link (precisa do e-mail configurado, veja "E-mail pela API do Gmail") e, na tela **Criar grupo**, crie o grupo. Quem cria o grupo é o admin dele.

**Manter acordado (opcional):** o serviço gratuito dorme depois de 15 min sem uso e leva ~1 min para acordar. Um ping em `https://<seu-serviço>.onrender.com/health` a cada 14 min (cron-job.org ou UptimeRobot, gratuitos) evita a espera. Sempre ligado, ele usa ~744 h das 750 h gratuitas do mês, então mantenha só este serviço gratuito no workspace.

**Limites do plano gratuito** (seção 9.5 da especificação): o banco **expira 30 dias depois de criado** (a data fica em `SystemInfo.dbCreatedAt`; veja "Renovação do banco" abaixo), o disco do serviço é apagado a cada deploy e o SMTP é bloqueado (por isso o e-mail sai pela API do Gmail).

**Como o start funciona:** `npm run start:prod` (`srv/start.js`) converte a `DATABASE_URL` nas credenciais do CAP, atualiza o schema do banco (`schema_evolution: auto`) e sobe o servidor. Se o schema falhar, o servidor não sobe e o deploy anterior continua no ar.

## E-mail pela API do Gmail

Em desenvolvimento, `MAIL_PROVIDER=console` só mostra os e-mails no log. Para enviar de verdade (produção), configure uma vez a conta Gmail do grupo:

1. No [Google Cloud Console](https://console.cloud.google.com/), entre com a conta do grupo e crie um projeto.
2. **APIs e serviços → Biblioteca:** ative a **Gmail API**.
3. **Tela de consentimento OAuth** (Google Auth Platform): tipo *Externo*. Em **Branding**, preencha a página inicial (`https://<seu-serviço>.onrender.com`) e a política de privacidade (`https://<seu-serviço>.onrender.com/privacidade`), sem logotipo (logo exige verificação). Depois, em **Público**, clique em **Publicar app** para ficar *Em produção*: sem os dois links o botão fica bloqueado, e em *Teste* o Google só aceita os usuários de teste e o refresh token expira em 7 dias.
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

## Backup e renovação do banco

O banco gratuito do Render **expira 30 dias depois de criado** e não tem backup próprio. Dois workflows cuidam disso:

| Workflow | O que faz |
|---|---|
| [backup.yml](.github/workflows/backup.yml) | Todo dia às 05h23: copia o banco, **restaura a cópia num Postgres de teste** para provar que funciona, criptografa e guarda por 30 dias |
| [rotate-db.yml](.github/workflows/rotate-db.yml) | Renova o banco: manutenção → cópia testada → **apaga** o antigo → cria o novo → restaura → confere → app de volta |

**Configurar uma vez** (GitHub → Settings → Secrets and variables → Actions):

1. `RENDER_API_KEY`: Render → Account Settings → API Keys → Create API Key.
2. `BACKUP_PASSPHRASE`: a senha dos backups. Gere com `openssl rand -base64 32` e **guarde também num gerenciador de senhas**: sem ela, nenhum backup abre.
3. Em **Actions → Backup → Run workflow**, rode uma vez e confira se o artifact apareceu.

> **Atenção:** este repositório é público, então qualquer conta do GitHub consegue baixar os artifacts. A única proteção dos dados (CPF, e-mail) é a `BACKUP_PASSPHRASE`. Não use uma senha inventada. Se ela vazar, troque o secret e apague os artifacts antigos. Tornar o repositório privado elimina esse risco.

### Renovação do banco

A partir do dia 20 o painel do admin mostra o aviso, e os admins recebem e-mail nos dias 20, 23 e 25.

1. Escolha um horário longe de terça. O app fica fora do ar de 5 a 10 minutos.
2. **Actions → Renovar banco → Run workflow**, digite `RENOVAR` e confirme.
3. Verde: abra o app e confira. Vermelho: veja a última mensagem do log.
   - *"App de volta ao ar, com o banco antigo"*: nada foi apagado. Corrija a causa e rode de novo.
   - *"O banco antigo já foi apagado"*: o app fica em manutenção. Siga "Restaurar um backup".

Para renovar sozinho, crie a **variável** (não secret) `AUTO_ROTATE_DB` com `true`. Ele roda de madrugada a partir do 22º dia, pulando segunda, terça e quarta. Sugestão: faça a primeira renovação à mão.

### Restaurar um backup

Precisa de Docker, `gpg` e Node 24 no computador.

1. Em **Actions**, abra a execução (Backup ou Renovar banco), baixe o artifact e descompacte: sai um `.dump.gpg`.
2. Se o banco `futebol-db` ainda existe **com dados** e você quer trocá-los pelos do backup, apague-o antes no painel do Render. O script só grava em banco vazio.
3. Na pasta do projeto:

   ```bash
   read -rsp 'API key: ' RENDER_API_KEY && export RENDER_API_KEY && echo
   read -rsp 'Senha do backup: ' BACKUP_PASSPHRASE && export BACKUP_PASSPHRASE && echo
   node scripts/render-db.js restore caminho/do/arquivo.dump.gpg
   ```

   Ele testa o backup, cria o banco se não existir, restaura, confere, aponta o app para ele e tira da manutenção. Se o banco antigo era de outra versão do Postgres, informe com `PG_VERSION=16` antes do comando (o padrão é 18).

**Só olhar um backup**, sem mexer em produção:

```bash
gpg -o backup.dump -d arquivo.dump.gpg
docker run -d --name futebol-olhar -e POSTGRES_PASSWORD=local -p 127.0.0.1:5433:5432 postgres:18-alpine
docker exec -i futebol-olhar pg_restore -U postgres -d postgres --no-owner --no-acl < backup.dump
docker exec -it futebol-olhar psql -U postgres
docker rm -f futebol-olhar && rm backup.dump   # ao terminar: o arquivo aberto tem CPF
```

**Manutenção à mão:** com `MAINTENANCE=true` no Render, o app mostra só a página de manutenção e não toca no banco.
