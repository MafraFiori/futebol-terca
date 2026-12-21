// Regra do guard de rotas (issue #8; decisão D2.1 da especificação).
// Função pura, sem UI5 por dentro, para dar para testar no Jest (test/ui-guard.test.js).
sap.ui.define([], function () {
  "use strict";

  return {
    /**
     * Decide o que fazer antes de abrir uma rota.
     * @param {object} o
     * @param {string|null} o.routeName rota do hash (null se nenhuma rota casou)
     * @param {boolean} o.isPublic se a rota é pública (login, esqueci a senha...)
     * @param {object|null} o.session resposta do GET /auth/me, ou null sem sessão
     * @param {boolean} o.requireAdmin true no app do admin
     * @param {string} o.homeRoute rota inicial do app
     * @param {string} [o.noGroupRoute] rota para quem tem conta mas ainda não
     *   está em nenhum grupo (multi-grupo, #50): "Criar grupo" no app do jogador
     * @returns {{allow: true} | {route: string, remember?: boolean} | {url: string}}
     *   allow: segue; route: vai para outra rota (remember: guardar o hash pedido
     *   para voltar a ele depois do login); url: sai do app (outra página).
     */
    decide: function (o) {
      if (o.isPublic) {
        // Já logado não precisa ver o login de novo. Os links de e-mail
        // (convite, redefinir) abrem mesmo assim.
        return o.session && o.routeName === "login" ? { route: o.homeRoute } : { allow: true };
      }
      if (!o.session) {
        return { route: "login", remember: true };
      }
      if (o.requireAdmin && !o.session.isAdmin) {
        return { url: "/player/" };
      }
      // Conta sem grupo (acabou de confirmar o e-mail, ou saiu do único grupo):
      // nenhuma tela do grupo abre; só "Criar grupo" (ou o link de um convite).
      if (o.session.hasGroup === false && o.routeName !== o.noGroupRoute) {
        return o.noGroupRoute ? { route: o.noGroupRoute } : { url: "/player/" };
      }
      return { allow: true };
    }
  };
});
