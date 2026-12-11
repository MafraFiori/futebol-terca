// Vou / Não vou (issue #15), usado pela agenda e pelo detalhe do evento.
// As regras estão no servidor (srv/lib/attendance.js); aqui só chamar a action,
// confirmar a desistência e contar o resultado ao jogador. Avulso que confirma
// um jogo recebe a diária (#18): o app mostra o valor e oferece pagar na hora.
sap.ui.define(["sap/m/MessageBox", "sap/m/MessageToast", "sap/ui/core/format/NumberFormat"], function (MessageBox, MessageToast, NumberFormat) {
  "use strict";

  var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

  /** "Presença confirmada. A diária deste jogo é R$ 25,00." → Pagar agora / Depois. */
  function offerPayment(oController, oResult) {
    var sPay = oController.getText("presence.payNow");
    MessageBox.confirm(oController.getText("presence.dropInFee", [MONEY.format(Number(oResult.chargeAmount) || 0)]), {
      title: oController.getText("presence.confirmedTitle"),
      actions: [sPay, oController.getText("presence.payLater")],
      emphasizedAction: sPay,
      onClose: function (sChosen) {
        if (sChosen === sPay) {
          oController.navTo("chargeDetail", { chargeId: oResult.chargeId });
        }
      }
    });
  }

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

    /** Jogo: "Linha 10/14 · Goleiros 1/2". Outros: "3 vagas restantes" ou "8 confirmados". */
    spotsText: function (oController, sCategory, iConfirmed, iTotal, iLeft, iOutfield, iOutfieldSlots, iKeepers, iKeeperSlots) {
      if (!sCategory) {
        return "";
      }
      if (sCategory === "MATCH") {
        return oController.getText("event.spotsByPosition", [iOutfield || 0, iOutfieldSlots || 0, iKeepers || 0, iKeeperSlots || 0]);
      }
      if (iTotal === null || iTotal === undefined) {
        return oController.getText("event.confirmedNoLimit", [iConfirmed || 0]);
      }
      if (!iLeft) {
        return oController.getText("event.full");
      }
      return oController.getText(iLeft === 1 ? "event.spotLeft" : "event.spotsLeft", [iLeft]);
    },

    confirm: function (oController, oRow) {
      return run(oController, "MyEvents_confirm", oRow).then(function (oResult) {
        if (oResult.chargeId) {
          offerPayment(oController, oResult);
          return;
        }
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
