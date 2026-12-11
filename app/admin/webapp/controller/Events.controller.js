// Lista de eventos (issue #14): filtros, tabela com exportação e criação de
// evento num Dialog com SmartForm sobre createEntry (grupo adiado "changes").
sap.ui.define(
  ["futebol/common/controller/BaseController", "sap/m/MessageBox", "futebol/common/model/errors"],
  function (BaseController, MessageBox, errors) {
    "use strict";

    var MS_PER_DAY = 24 * 60 * 60 * 1000;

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

      /**
       * Abre o diálogo já com o jogo de terça, a próxima data do dia padrão, o
       * horário e o local da Central de Configurações.
       */
      onNewEvent: function () {
        var oView = this.getView();
        oView.setBusy(true);
        Promise.all([
          this._read("/Settings(1)", { $select: "defaultWeekday,defaultTime,defaultLocation" }),
          this._read("/EventTypes", { $filter: "category eq 'MATCH' and active eq true", $select: "ID", $top: 1 })
        ]).then(
          function (aResults) {
            oView.setBusy(false);
            var oSettings = aResults[0];
            var oMatch = aResults[1].results[0];
            this._openNew({
              eventType_ID: oMatch && oMatch.ID,
              eventDate: this._nextWeekday(oSettings.defaultWeekday),
              startTime: oSettings.defaultTime,
              location: oSettings.defaultLocation
            });
          }.bind(this),
          function () {
            // Sem a configuração ainda dá para criar: o servidor completa o resto.
            oView.setBusy(false);
            this._openNew({});
          }.bind(this)
        );
      },

      onSaveNew: function () {
        var oModel = this.getModel();
        var oDialog = this.byId("newEventDialog");
        this.byId("newEventForm")
          .check()
          .then(
            function (aErrors) {
              if (aErrors.length) {
                return;
              }
              oDialog.setBusy(true);
              oModel.submitChanges({
                groupId: "changes",
                success: function (oData) {
                  oDialog.setBusy(false);
                  var sError = errors.batchMessage(oData, this.getText("error.generic"));
                  if (sError) {
                    MessageBox.error(sError);
                    return;
                  }
                  var sId = this._oNewContext.getProperty("ID");
                  this._oNewContext = null;
                  oDialog.close();
                  // No detalhe o admin confere o que veio da configuração e publica.
                  this.navTo("eventDetail", { eventId: sId });
                }.bind(this),
                error: function (oError) {
                  oDialog.setBusy(false);
                  this.showError(oError);
                }.bind(this)
              });
            }.bind(this)
          );
      },

      onCancelNew: function (oPromise) {
        this.byId("newEventDialog").close();
        // escapeHandler recebe { resolve, reject }; o botão, um evento.
        if (oPromise && typeof oPromise.resolve === "function") {
          oPromise.resolve();
        }
      },

      /** Fechou sem salvar: descarta o registro criado no modelo. */
      onNewDialogClosed: function () {
        if (this._oNewContext) {
          this.getModel().resetChanges([this._oNewContext.getPath()], false, true);
          this._oNewContext = null;
        }
      },

      _openNew: function (oProperties) {
        this._oNewContext = this.getModel().createEntry("/Events", {
          groupId: "changes",
          properties: oProperties
        });
        this._getNewDialog().then(
          function (oDialog) {
            oDialog.setBindingContext(this._oNewContext);
            oDialog.open();
          }.bind(this)
        );
      },

      /**
       * Próxima data (hoje inclusive) no dia da semana padrão: 1 = segunda ... 7 = domingo.
       * Edm.DateTime de data pura vai como meia-noite UTC.
       */
      _nextWeekday: function (iIsoWeekday) {
        var oToday = new Date();
        var iToday = oToday.getDay() || 7;
        var iAhead = ((iIsoWeekday || 2) - iToday + 7) % 7;
        var oUtc = Date.UTC(oToday.getFullYear(), oToday.getMonth(), oToday.getDate());
        return new Date(oUtc + iAhead * MS_PER_DAY);
      },

      _read: function (sPath, oUrlParameters) {
        var oModel = this.getModel();
        return new Promise(function (resolve, reject) {
          oModel.read(sPath, { groupId: "actions", urlParameters: oUrlParameters, success: resolve, error: reject });
        });
      },

      _getNewDialog: function () {
        if (!this._pNewDialog) {
          this._pNewDialog = this.loadFragment({ name: "futebol.admin.view.NewEventDialog" });
        }
        return this._pNewDialog;
      }
    });
  }
);
