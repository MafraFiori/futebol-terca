// Rankings (issue #33): a aba vira o filtro `board` no beforeRebindTable, e o
// pódio é lido com os mesmos filtros da tabela.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter"
  ],
  function (BaseController, JSONModel, Filter, FilterOperator, Sorter) {
    "use strict";

    return BaseController.extend("futebol.player.controller.Rankings", {
      onInit: function () {
        this._oViewModel = new JSONModel({ board: "GOALS", stats: true, mvp: true, podium: [] });
        this.setModel(this._oViewModel, "rankingsView");
        this.getRouter().getRoute("rankings").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function () {
        this.getModel()
          .metadataLoaded()
          .then(
            function () {
              return this._read("/PublicSettings(1)", { urlParameters: { $select: "ID,statsEnabled,mvpEnabled,votingEnabled" } });
            }.bind(this)
          )
          .then(
            function (oSettings) {
              var bStats = oSettings.statsEnabled !== false;
              var bMvp = oSettings.votingEnabled !== false && oSettings.mvpEnabled !== false;
              var sBoard = this._oViewModel.getProperty("/board");
              this._oViewModel.setProperty("/stats", bStats);
              this._oViewModel.setProperty("/mvp", bMvp);
              if ((!bStats && sBoard !== "MVP" && sBoard !== "ATTENDANCE") || (!bMvp && sBoard === "MVP")) {
                this._oViewModel.setProperty("/board", bStats ? "GOALS" : "ATTENDANCE");
              }
              this._rebind();
            }.bind(this),
            this.showError.bind(this)
          );
      },

      onTabSelect: function () {
        this._rebind();
      },

      onBeforeRebind: function (oEvent) {
        var oParams = oEvent.getParameter("bindingParams");
        oParams.filters.push(new Filter("board", FilterOperator.EQ, this._oViewModel.getProperty("/board")));
        if (!oParams.sorter.length) {
          oParams.sorter = [new Sorter("position")];
        }
        this._loadPodium(oParams.filters.slice());
      },

      /** Três primeiros; o campeão fica no meio (2º, 1º, 3º). */
      _loadPodium: function (aFilters) {
        var iRequest = (this._iRequest = (this._iRequest || 0) + 1);
        this._read("/Rankings", { filters: aFilters, sorters: [new Sorter("position")], urlParameters: { $top: 3 } }).then(
          function (oData) {
            if (iRequest !== this._iRequest) {
              return; // resposta de uma aba ou filtro que já mudou
            }
            var aTop = oData.results;
            if (aTop.length === 3) {
              aTop = [aTop[1], aTop[0], aTop[2]];
            }
            this._oViewModel.setProperty("/podium", aTop);
          }.bind(this),
          function () {
            this._oViewModel.setProperty("/podium", []);
          }.bind(this)
        );
      },

      /** A linha de quem está vendo fica marcada. */
      onUpdateFinished: function (oEvent) {
        oEvent
          .getSource()
          .getItems()
          .forEach(function (oItem) {
            var oContext = oItem.getBindingContext();
            oItem.setHighlight(oContext && oContext.getProperty("mine") ? "Success" : "None");
          });
      },

      totalText: function (sBoard, iTotal) {
        return sBoard ? this.getText("rankings." + (iTotal === 1 ? "one." : "many.") + sBoard, [iTotal]) : "";
      },

      _rebind: function () {
        var oTable = this.byId("stRankings");
        if (oTable.isInitialised()) {
          oTable.rebindTable();
        }
      }
    });
  }
);
