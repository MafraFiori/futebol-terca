// Agenda do jogador (issue #15): abas Próximos/Histórico, Vou / Não vou na
// linha selecionada e navegação para o detalhe do evento.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter",
    "./presence"
  ],
  function (BaseController, JSONModel, Filter, FilterOperator, Sorter, presence) {
    "use strict";

    return BaseController.extend("futebol.player.controller.Agenda", {
      onInit: function () {
        this._oViewModel = new JSONModel({ tab: "upcoming", selected: null, hint: "" });
        this.setModel(this._oViewModel, "agendaView");
        // Voltou do detalhe (ou de uma notificação): a resposta pode ter mudado.
        this.getRouter().getRoute("agenda").attachPatternMatched(this._reload, this);
      },

      onTabSelect: function () {
        this._reload();
      },

      /** Próximos: de hoje em diante, do mais perto. Histórico: até ontem, do mais recente. */
      onBeforeRebind: function (oEvent) {
        var oParams = oEvent.getParameter("bindingParams");
        var bHistory = this._oViewModel.getProperty("/tab") === "history";
        oParams.filters.push(new Filter("eventDate", bHistory ? FilterOperator.LT : FilterOperator.GE, presence.today()));
        oParams.sorter = [new Sorter("eventDate", bHistory), new Sorter("startTime", bHistory)];
      },

      /** A SmartTable gera as linhas como inativas: vira navegação para o detalhe. */
      onUpdateFinished: function (oEvent) {
        var oTable = oEvent.getSource();
        oTable.getItems().forEach(function (oItem) {
          oItem.setType("Navigation");
        });
        // Depois de recarregar, a seleção some: limpa os botões também.
        if (!oTable.getSelectedItem()) {
          this._select(null);
        }
      },

      onSelectionChange: function (oEvent) {
        var oItem = oEvent.getParameter("listItem");
        this._select(oItem && oItem.getSelected() ? oItem.getBindingContext().getObject() : null);
      },

      onItemPress: function (oEvent) {
        var oContext = oEvent.getParameter("listItem").getBindingContext();
        this.navTo("eventDetail", { eventId: oContext.getProperty("eventId") });
      },

      onGoCharges: function () {
        this.navTo("charges");
      },

      onConfirm: function () {
        presence.confirm(this, this._oViewModel.getProperty("/selected")).then(this._reload.bind(this));
      },

      onDecline: function () {
        presence.decline(this, this._oViewModel.getProperty("/selected")).then(this._reload.bind(this));
      },

      _select: function (oRow) {
        this._oViewModel.setProperty("/selected", oRow);
        this._oViewModel.setProperty("/hint", oRow ? presence.hint(oRow) : "");
      },

      _reload: function () {
        this._select(null);
        var oTable = this.byId("stAgenda");
        if (oTable.isInitialised && oTable.isInitialised()) {
          oTable.getTable().removeSelections(true);
          oTable.rebindTable();
        }
      }
    });
  }
);
