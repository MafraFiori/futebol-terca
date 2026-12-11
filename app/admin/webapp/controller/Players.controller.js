// Lista de jogadores (issue #12): filtros, tabela com exportação e cadastro de
// jogador num Dialog com SmartForm sobre createEntry (grupo adiado "changes").
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/m/MessageBox",
    "futebol/common/model/errors",
    "./ResultDialogs"
  ],
  function (BaseController, MessageBox, errors, ResultDialogs) {
    "use strict";

    return BaseController.extend("futebol.admin.controller.Players", {
      onInit: function () {
        // Volta do detalhe ou de um cadastro: recarrega a lista (nomes e status podem ter mudado).
        this.getRouter()
          .getRoute("players")
          .attachPatternMatched(function () {
            var oTable = this.byId("stPlayers");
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
        this.navTo("playerDetail", { playerId: oContext.getProperty("ID") });
      },

      onNewPlayer: function () {
        var oModel = this.getModel();
        this._oNewContext = oModel.createEntry("/Players", {
          groupId: "changes",
          properties: { playerType: "MONTHLY" }
        });
        this._getNewDialog().then(
          function (oDialog) {
            oDialog.setBindingContext(this._oNewContext);
            oDialog.open();
          }.bind(this)
        );
      },

      onSaveNew: function () {
        var oModel = this.getModel();
        var oDialog = this.byId("newPlayerDialog");
        var oForm = this.byId("newPlayerForm");
        // Campos obrigatórios e formatos (data, e-mail) antes de ir ao servidor.
        oForm.check().then(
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
                  // O registro continua pendente: o admin corrige e salva de novo.
                  MessageBox.error(sError);
                  return;
                }
                var sId = this._oNewContext.getProperty("ID");
                var sName = this._oNewContext.getProperty("nickname") || this._oNewContext.getProperty("fullName");
                this._oNewContext = null;
                oDialog.close();
                this._askInvite(sId, sName);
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
        this.byId("newPlayerDialog").close();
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

      /** Cadastrou: já envia o convite (#13)? Depois abre o detalhe de qualquer jeito. */
      _askInvite: function (sId, sName) {
        var sSend = this.getText("player.invite");
        var sLater = this.getText("players.inviteLater");
        var fnOpenDetail = this.navTo.bind(this, "playerDetail", { playerId: sId });
        MessageBox.success(this.getText("players.createdAskInvite", [sName]), {
          actions: [sSend, sLater],
          emphasizedAction: sSend,
          onClose: function (sChosen) {
            if (sChosen !== sSend) {
              fnOpenDetail();
              return;
            }
            this.callAction("Players_invite", { ID: sId }).then(
              function (oResult) {
                fnOpenDetail();
                ResultDialogs.invitation(this, oResult);
              }.bind(this),
              fnOpenDetail // o erro já apareceu; no detalhe dá para tentar de novo
            );
          }.bind(this)
        });
      },

      _getNewDialog: function () {
        if (!this._pNewDialog) {
          this._pNewDialog = this.loadFragment({ name: "futebol.admin.view.NewPlayerDialog" });
        }
        return this._pNewDialog;
      }
    });
  }
);
