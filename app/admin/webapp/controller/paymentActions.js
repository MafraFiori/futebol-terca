// Aprovar, rejeitar e cancelar cobranças (issue #20), em lote na lista ou uma
// no detalhe. Rejeitar pede o motivo (vai para o jogador); cancelar aceita um
// motivo opcional. Uma que falha não desfaz as outras: o resumo diz quais.
sap.ui.define(["sap/ui/model/json/JSONModel", "sap/m/MessageBox", "sap/m/MessageToast"], function (JSONModel, MessageBox, MessageToast) {
  "use strict";

  /** "Ana (Mensalidade 12/2026)": como cada cobrança aparece nas mensagens. */
  function label(oRow) {
    return (oRow.playerNickname || oRow.playerName || "") + " (" + (oRow.description || "") + ")";
  }

  /** Manda a action para cada linha e mostra o resumo. Resolve sempre. */
  function run(oController, sAction, aRows, oExtra, sDoneKey) {
    var aParams = aRows.map(function (oRow) {
      return Object.assign({ ID: oRow.ID }, oExtra || {});
    });
    return oController.callActionEach(sAction, aParams).then(function (oResult) {
      if (!oResult.failed.length) {
        MessageToast.show(oController.getText(sDoneKey, [oResult.ok.length]));
        return;
      }
      var mById = {};
      aRows.forEach(function (oRow) {
        mById[oRow.ID] = oRow;
      });
      var sDetails = oResult.failed
        .map(function (f) {
          return "• " + label(mById[f.params.ID]) + ": " + f.message;
        })
        .join("\n");
      MessageBox.warning(oController.getText("payments.partial", [oResult.ok.length, oResult.failed.length]), {
        details: sDetails,
        contentWidth: "28rem"
      });
    });
  }

  /** Abre o diálogo de motivo e resolve com o texto quando o admin confirma. */
  function askReason(oController, oConfig) {
    var oModel = oController.getModel("reason");
    oModel.setData(Object.assign({ value: "", valid: !oConfig.required }, oConfig));
    if (!oController._pReasonDialog) {
      oController._pReasonDialog = oController.loadFragment({ name: "futebol.admin.view.ReasonDialog" });
    }
    return new Promise(function (resolve) {
      oController._fnReasonResolve = resolve;
      oController._pReasonDialog.then(function (oDialog) {
        oDialog.open();
      });
    });
  }

  return {
    init: function (oController) {
      oController.setModel(new JSONModel({}), "reason");
    },

    approve: function (oController, aRows) {
      var sAction = oController.getText("payments.approve");
      return new Promise(function (resolve) {
        MessageBox.confirm(oController.getText("payments.approveConfirm", [aRows.length]), {
          title: sAction,
          actions: [sAction, MessageBox.Action.CANCEL],
          emphasizedAction: sAction,
          onClose: function (sChosen) {
            if (sChosen !== sAction) {
              return;
            }
            run(oController, "Charges_approve", aRows, null, "payments.approved").then(resolve);
          }
        });
      });
    },

    reject: function (oController, aRows) {
      return askReason(oController, {
        title: oController.getText("payments.reject"),
        text: oController.getText("payments.rejectText", [aRows.length]),
        label: oController.getText("payments.reason"),
        placeholder: oController.getText("payments.rejectPlaceholder"),
        action: oController.getText("payments.reject"),
        required: true
      }).then(function (sReason) {
        return run(oController, "Charges_reject", aRows, { reason: sReason }, "payments.rejected");
      });
    },

    cancel: function (oController, aRows) {
      return askReason(oController, {
        title: oController.getText("payments.cancel"),
        text: oController.getText("payments.cancelText", [aRows.length]),
        label: oController.getText("payments.reasonOptional"),
        placeholder: oController.getText("payments.cancelPlaceholder"),
        action: oController.getText("payments.cancel"),
        required: false
      }).then(function (sReason) {
        return run(oController, "Charges_cancel", aRows, { reason: sReason }, "payments.cancelled");
      });
    },

    onReasonChange: function (oController) {
      var oModel = oController.getModel("reason");
      oModel.setProperty("/valid", !oModel.getProperty("/required") || !!String(oModel.getProperty("/value") || "").trim());
    },

    onReasonConfirm: function (oController) {
      var sReason = String(oController.getModel("reason").getProperty("/value") || "").trim();
      var fnResolve = oController._fnReasonResolve;
      oController._fnReasonResolve = null;
      oController.byId("reasonDialog").close();
      if (fnResolve) {
        fnResolve(sReason);
      }
    },

    onReasonCancel: function (oController, oPromise) {
      oController._fnReasonResolve = null; // a promise fica pendente: nada acontece
      oController.byId("reasonDialog").close();
      if (oPromise && typeof oPromise.resolve === "function") {
        oPromise.resolve();
      }
    },

    onReasonClosed: function (oController) {
      oController._fnReasonResolve = null;
    }
  };
});
