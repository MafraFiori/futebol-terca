// Convites para a conta logada (multi-grupo, #51; seção 11.5): o admin de um
// grupo convidou o e-mail de quem já tem conta. Aparecem na tela "Criar grupo"
// (conta sem grupo) e num aviso dentro do app (quem já está em algum grupo).
sap.ui.define([], function () {
  "use strict";

  var URL = "/odata/v4/account/";
  // Avisados nesta aba: "Depois" não pergunta de novo a cada troca de tela.
  var SEEN_KEY = "futebol.invitationsSeen";

  function call(sPath, oBody) {
    return fetch(URL + sPath, {
      method: oBody ? "POST" : "GET",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: oBody ? JSON.stringify(oBody) : undefined
    }).then(function (oRes) {
      if (oRes.ok) {
        return oRes.json();
      }
      // Mesmo formato do authAction, para o showError ler a mensagem.
      return oRes.text().then(function (sText) {
        return Promise.reject({ statusCode: oRes.status, responseText: sText });
      });
    });
  }

  return {
    /** Convites válidos: [{ ID, groupName, expiresAt }]. Erro ou sem sessão: []. */
    load: function () {
      return call("myInvitations()")
        .then(function (oData) {
          return oData.value || [];
        })
        .catch(function () {
          return [];
        });
    },

    /** Aceita e recarrega a página já no grupo novo (sessão, marca e modelo de dados). */
    join: function (sInvitationId) {
      return call("joinGroup", { invitationId: sInvitationId }).then(function () {
        window.location.replace(window.location.pathname + "#/");
        window.location.reload();
      });
    },

    /** Só os que ainda não foram mostrados no aviso desta aba. */
    unseen: function (aInvitations) {
      var aSeen = JSON.parse(window.sessionStorage.getItem(SEEN_KEY) || "[]");
      return aInvitations.filter(function (o) {
        return aSeen.indexOf(o.ID) < 0;
      });
    },

    markSeen: function (aInvitations) {
      var aSeen = JSON.parse(window.sessionStorage.getItem(SEEN_KEY) || "[]");
      window.sessionStorage.setItem(
        SEEN_KEY,
        JSON.stringify(
          aSeen.concat(
            aInvitations.map(function (o) {
              return o.ID;
            })
          )
        )
      );
    }
  };
});
