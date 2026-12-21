// Ratear custo (issue #39), usado no detalhe do evento e na prestação de contas.
// Já vem com a soma das despesas do evento; o admin pode ajustar.
sap.ui.define(
  ["sap/ui/model/json/JSONModel", "sap/ui/core/format/NumberFormat", "sap/m/MessageToast"],
  function (JSONModel, NumberFormat, MessageToast) {
    "use strict";

    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    return {
      /** @param {function} fnDone chamada depois de ratear (recarregar a tela) */
      open: function (oController, fnDone) {
        var oEvent = oController.getView().getBindingContext().getObject();
        var fExpenses = Number(oEvent.accountExpenses) || 0;
        oController._split = { eventId: oEvent.ID, done: fnDone };
        oController.setModel(
          new JSONModel({
            totalCost: fExpenses || null,
            intro: oController.getText("split.intro", [oEvent.confirmedCount]),
            hint: fExpenses ? oController.getText("split.fromExpenses", [MONEY.format(fExpenses)]) : oController.getText("split.noExpenses")
          }),
          "split"
        );
        oController._pSplit = oController._pSplit || oController.loadFragment({ name: "futebol.admin.view.SplitCostsDialog" });
        oController._pSplit.then(function (oDialog) {
          oDialog.open();
        });
      },

      save: function (oController) {
        var fTotal = Number(oController.getModel("split").getProperty("/totalCost"));
        oController.callAction("Events_splitCosts", { ID: oController._split.eventId, totalCost: fTotal.toFixed(2) }).then(
          function (oResult) {
            oController.byId("splitDialog").close();
            MessageToast.show(oController.getText("split.done", [MONEY.format(Number(oResult.splitAmount)), oResult.charges]));
            oController._split.done();
          },
          function () {} // o callAction já mostrou o erro
        );
      },

      close: function (oController) {
        oController.byId("splitDialog").close();
      }
    };
  }
);
