// Sessão do usuário no navegador (issue #8). O cookie é HttpOnly, então o app
// não lê o token: pergunta ao servidor quem está logado (GET /auth/me).
// O modelo "session" fica disponível nas views: {session>/fullName}, {session>/isAdmin}...
sap.ui.define(["sap/ui/model/json/JSONModel"], function (JSONModel) {
  "use strict";

  var oModel = new JSONModel({ loggedIn: false });

  return {
    model: oModel,

    /** Consulta o servidor. Sem sessão (401) ou sem rede, fica deslogado. */
    load: function () {
      return fetch("/auth/me", { credentials: "same-origin", headers: { Accept: "application/json" } })
        .then(function (oRes) {
          return oRes.ok ? oRes.json() : null;
        })
        .catch(function () {
          return null;
        })
        .then(
          function (oData) {
            this.set(oData);
            return oData;
          }.bind(this)
        );
    },

    /** Grava os dados do /auth/me (ou do login, #9). null = deslogado. */
    set: function (oData) {
      oModel.setData(oData ? Object.assign({ loggedIn: true }, oData) : { loggedIn: false }, false);
    },

    /** Dados da sessão, ou null se não houver. */
    get: function () {
      var oData = oModel.getData();
      return oData.loggedIn ? oData : null;
    },

    /** Apaga o cookie no servidor. */
    logout: function () {
      return fetch("/odata/v4/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      })
        .catch(function () {})
        .then(
          function () {
            this.set(null);
          }.bind(this)
        );
    }
  };
});
