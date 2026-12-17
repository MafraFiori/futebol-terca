// Financeiro do jogador (issue #19): tiles de Me, abas com contadores e a
// lista de MyCharges. As abas viram filtro de status no beforeRebindTable.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter",
    "sap/ui/core/format/NumberFormat",
    "sap/ui/core/format/DateFormat"
  ],
  function (BaseController, JSONModel, Filter, FilterOperator, Sorter, NumberFormat, DateFormat) {
    "use strict";

    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    var DAY = DateFormat.getDateInstance({ pattern: "dd/MM/yyyy", UTC: true });

    // Status de cada aba. Cancelada não aparece: não há nada a fazer com ela.
    var TABS = {
      open: ["PENDING", "REJECTED"],
      review: ["REPORTED"],
      paid: ["APPROVED"]
    };

    function statusFilter(sTab) {
      return new Filter({
        filters: TABS[sTab].map(function (sStatus) {
          return new Filter("status", FilterOperator.EQ, sStatus);
        }),
        and: false
      });
    }

    return BaseController.extend("futebol.player.controller.Charges", {
      onInit: function () {
        this._oViewModel = new JSONModel({ tab: "open", counts: { open: "", review: "", paid: "" }, group: [] });
        this.setModel(this._oViewModel, "chargesView");
        this.setModel(new JSONModel({}), "me");
        // Voltou do detalhe (pagou, enviou comprovante): números e lista mudam.
        this.getRouter().getRoute("charges").attachPatternMatched(this._reload, this);
      },

      onTabSelect: function () {
        this._rebind();
      },

      onTileOpen: function () {
        this._oViewModel.setProperty("/tab", "open");
        this._rebind();
      },

      onTilePaid: function () {
        this._oViewModel.setProperty("/tab", "paid");
        this._rebind();
      },

      /** Pendentes: vence primeiro em cima. Em análise e pagos: mais recentes em cima. */
      onBeforeRebind: function (oEvent) {
        var oParams = oEvent.getParameter("bindingParams");
        var sTab = this._oViewModel.getProperty("/tab");
        oParams.filters.push(statusFilter(sTab));
        if (!oParams.sorter || !oParams.sorter.length) {
          oParams.sorter = [new Sorter("dueDate", sTab !== "open"), new Sorter("createdAt", true)];
        }
      },

      onUpdateFinished: function (oEvent) {
        oEvent
          .getSource()
          .getItems()
          .forEach(function (oItem) {
            oItem.setType("Navigation");
          });
      },

      onItemPress: function (oEvent) {
        this.navTo("chargeDetail", { chargeId: oEvent.getParameter("listItem").getBindingContext().getProperty("ID") });
      },

      onGroupPending: function () {
        if (!this._pGroup) {
          this._pGroup = this.loadFragment({ name: "futebol.player.view.GroupPendingDialog" });
        }
        this._pGroup.then(function (oDialog) {
          oDialog.open();
        });
      },

      onCloseGroupPending: function () {
        this.byId("groupPendingDialog").close();
      },

      groupPendingText: function (iCharges, oOldest) {
        return oOldest ? this.getText(iCharges === 1 ? "charges.groupOne" : "charges.groupMany", [iCharges, DAY.format(oOldest)]) : "";
      },

      money: function (vAmount) {
        return MONEY.format(Number(vAmount) || 0);
      },

      _reload: function () {
        this._loadFigures();
        this._rebind();
      },

      _rebind: function () {
        var oTable = this.byId("stCharges");
        if (oTable.isInitialised && oTable.isInitialised()) {
          oTable.rebindTable();
        }
      },

      /** Tiles (de Me) e os contadores das abas. */
      _loadFigures: function () {
        var oModel = this.getModel();
        var oSession = this.getModel("session");
        var sId = oSession && oSession.getProperty("/id");
        oModel.metadataLoaded().then(
          function () {
            if (sId) {
              oModel.read(oModel.createKey("/Me", { ID: sId }), {
                urlParameters: { $select: "ID,openAmount,openCharges,paidThisYear" },
                success: function (oData) {
                  this.getModel("me").setData(oData);
                }.bind(this)
              });
            }
            oModel.read("/GroupPendingCharges", {
              success: function (oData) {
                this._oViewModel.setProperty("/group", oData.results);
              }.bind(this)
            });
            Object.keys(TABS).forEach(
              function (sTab) {
                oModel.read("/MyCharges/$count", {
                  filters: [statusFilter(sTab)],
                  success: function (iCount) {
                    this._oViewModel.setProperty("/counts/" + sTab, String(iCount));
                  }.bind(this)
                });
              }.bind(this)
            );
          }.bind(this)
        );
      }
    });
  }
);
