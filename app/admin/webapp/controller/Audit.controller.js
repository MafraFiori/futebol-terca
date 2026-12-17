// Auditoria (issue #44): lista só leitura com filtros e detalhe do registro.
sap.ui.define(
  ["futebol/common/controller/BaseController", "sap/ui/model/Filter", "sap/ui/model/FilterOperator", "sap/ui/model/Sorter"],
  function (BaseController, Filter, FilterOperator, Sorter) {
    "use strict";

    return BaseController.extend("futebol.admin.controller.Audit", {
      onInit: function () {
        this.getRouter()
          .getRoute("audit")
          .attachPatternMatched(function () {
            var oTable = this.byId("stAudit");
            if (oTable.isInitialised && oTable.isInitialised()) {
              oTable.rebindTable(); // outra tela pode ter gerado registros
            }
          }, this);
      },

      /** Período no fuso de quem olha: do começo do primeiro dia ao fim do último. */
      onBeforeRebind: function (oEvent) {
        var mBinding = oEvent.getParameter("bindingParams");
        var oPeriod = this.byId("periodFilter");
        var oFrom = oPeriod.getDateValue();
        var oTo = oPeriod.getSecondDateValue() || oFrom;
        if (oFrom) {
          var oEnd = new Date(oTo.getFullYear(), oTo.getMonth(), oTo.getDate(), 23, 59, 59, 999);
          mBinding.filters.push(new Filter("createdAt", FilterOperator.BT, oFrom, oEnd));
        }
        if (!mBinding.sorter.length) {
          mBinding.sorter.push(new Sorter("createdAt", true));
        }
      },

      onPeriodChange: function (oEvent) {
        if (!oEvent.getParameter("valid")) {
          oEvent.getSource().setValueState("Error");
          return;
        }
        oEvent.getSource().setValueState("None");
        var oBar = this.byId("sfbAudit");
        oBar.fireFilterChange(oEvent);
        if (oBar.getLiveMode()) {
          oBar.search();
        }
      },

      onClearFilters: function () {
        this.byId("periodFilter").setValue("").setValueState("None");
      },

      onUpdateFinished: function (oEvent) {
        oEvent
          .getSource()
          .getItems()
          .forEach(function (oItem) {
            oItem.setType("Active");
          });
      },

      onItemPress: function (oEvent) {
        var oContext = oEvent.getParameter("listItem").getBindingContext();
        this._pDialog = this._pDialog || this.loadFragment({ name: "futebol.admin.view.AuditDetailDialog" });
        this._pDialog.then(function (oDialog) {
          oDialog.setBindingContext(oContext);
          oDialog.open();
        });
      },

      onCloseDetail: function () {
        this.byId("auditDialog").close();
      }
    });
  }
);
