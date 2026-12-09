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

## E-mail pela API do Gmail

Em desenvolvimento, `MAIL_PROVIDER=console` só mostra os e-mails no log. Para enviar de verdade (produção), configure uma vez a conta Gmail do grupo:

1. No [Google Cloud Console](https://console.cloud.google.com/), entre com a conta do grupo e crie um projeto.
2. **APIs e serviços → Biblioteca:** ative a **Gmail API**.
3. **Tela de consentimento OAuth:** tipo *Externo*, com a própria conta do grupo como usuária de teste. Depois clique em **Publicar app** para ficar *Em produção*. Em *Teste*, o refresh token expira em 7 dias.
4. **Credenciais → Criar credenciais → ID do cliente OAuth:** tipo *Aplicativo da Web*, com o URI de redirecionamento `https://developers.google.com/oauthplayground`. Guarde o *client ID* e o *client secret*.
5. No [OAuth Playground](https://developers.google.com/oauthplayground): na engrenagem, marque *Use your own OAuth credentials* e cole o ID e o segredo. Autorize o escopo `https://www.googleapis.com/auth/gmail.send` com a conta do grupo e clique em *Exchange authorization code for tokens*. Copie o **refresh token**.
6. No Render (ou no `.env` para testar localmente): `MAIL_PROVIDER=gmail`, `MAIL_FROM`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` e `GMAIL_REFRESH_TOKEN`.

Se aparecer `invalid_grant` no log, o refresh token foi revogado ou expirou: repita o passo 5. Plano B: `MAIL_PROVIDER=brevo` com `BREVO_API_KEY` e o mesmo `MAIL_FROM` verificado como remetente na Brevo.
