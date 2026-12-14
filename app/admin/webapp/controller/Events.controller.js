// Lista de eventos (issue #14): filtros e tabela com exportação. "Novo evento"
// abre o assistente (#25, NewEvent).
sap.ui.define(
  ["futebol/common/controller/BaseController"],
  function (BaseController) {
    "use strict";

    return BaseController.extend("futebol.admin.controller.Events", {
      onInit: function () {
        // Volta do detalhe: status e confirmados podem ter mudado.
        this.getRouter()
          .getRoute("events")
          .attachPatternMatched(function () {
            var oTable = this.byId("stEvents");
            if (oTable.isInitialised && oTable.isInitialised()) {
              oTable.rebindTable();
            }
          }, this);
      },

      /** A SmartTable gera as linhas como inativas: vira navegação para o detalhe. */
      onUpdateFinished: function (oEvent) {
        oEvent
          .getSource()
          .getItems()
          .forEach(function (oItem) {
            oItem.setType("Navigation");
          });
      },

      onItemPress: function (oEvent) {
        var oContext = oEvent.getParameter("listItem").getBindingContext();
        this.navTo("eventDetail", { eventId: oContext.getProperty("ID") });
      },

      /** Assistente Novo evento (#25): tipo, dados, cobrança, regras e revisão. */
      onNewEvent: function () {
        this.navTo("newEvent");
      }
    });
  }
);
