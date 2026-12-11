// Vou / Não vou (issue #15), usado pela agenda e pelo detalhe do evento.
// As regras estão no servidor (srv/lib/attendance.js); aqui só chamar a action,
// confirmar a desistência e contar o resultado ao jogador.
sap.ui.define(["sap/m/MessageBox", "sap/m/MessageToast"], function (MessageBox, MessageToast) {
  "use strict";

  /** Nunca rejeita: em erro, o callAction já mostrou a mensagem e a promise fica pendente. */
  function run(oController, sAction, oRow) {
    return oController.callAction(sAction, { ID: oRow.ID }).then(
      function (oResult) {
        oController.getModel().refresh(true);
        return oResult;
      },
      function () {
        return new Promise(function () {});
      }
    );
  }

  return {
    /** Data de hoje (meia-noite UTC), para filtrar Edm.DateTime de data pura. */
    today: function () {
      var oNow = new Date();
      return new Date(Date.UTC(oNow.getFullYear(), oNow.getMonth(), oNow.getDate()));
    },

    /** O texto que explica a situação da linha: por que não dá, ou o que vai acontecer. */
    hint: function (oRow) {
      if (!oRow.canConfirm && oRow.confirmHint && oRow.status !== "CONFIRMED") {
        return oRow.confirmHint;
      }
      if (oRow.confirmGoesToWaitlist) {
        return oRow.confirmHint;
      }
      if (!oRow.canDecline && oRow.declineHint && oRow.status !== "DECLINED") {
        return oRow.declineHint;
      }
      return "";
    },

    confirm: function (oController, oRow) {
      return run(oController, "MyEvents_confirm", oRow).then(function (oResult) {
        MessageToast.show(
          oResult.status === "WAITLIST"
            ? oController.getText("presence.waitlisted", [oResult.waitlistPosition])
            : oController.getText("presence.confirmed")
        );
      });
    },

    /** Quem estava confirmado confirma a desistência: a vaga vai para a fila. */
    decline: function (oController, oRow) {
      var pAsk = Promise.resolve();
      if (oRow.status === "CONFIRMED") {
        var sAction = oController.getText("presence.withdraw");
        pAsk = new Promise(function (resolve) {
          MessageBox.confirm(oController.getText("presence.confirmWithdraw", [oRow.title]), {
            title: sAction,
            actions: [sAction, MessageBox.Action.CANCEL],
            emphasizedAction: sAction,
            onClose: function (sChosen) {
              if (sChosen === sAction) {
                resolve();
              }
            }
          });
        });
      }
      return pAsk
        .then(function () {
          return run(oController, "MyEvents_decline", oRow);
        })
        .then(function () {
          MessageToast.show(oController.getText("presence.declined"));
        });
    }
  };
});
