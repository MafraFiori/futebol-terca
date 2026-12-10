// Detalhe do jogador (issue #12): ObjectPage ligado a /Players(guid'...'),
// edição no grupo adiado "changes" (submitChanges/resetChanges).
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Messaging",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "futebol/common/model/errors"
  ],
  function (BaseController, JSONModel, Messaging, MessageToast, MessageBox, errors) {
    "use strict";

    return BaseController.extend("futebol.admin.controller.PlayerDetail", {
      onInit: function () {
        this._oViewModel = new JSONModel({ editable: false });
        this.setModel(this._oViewModel, "detailView");
        this.setModel(Messaging.getMessageModel(), "message");
        // Os SmartFields avisam erro de formato e as mensagens do backend aparecem nos campos.
        Messaging.registerObject(this.getView(), true);
        this.getRouter().getRoute("playerDetail").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function (oEvent) {
        var sId = oEvent.getParameter("arguments").playerId;
        var oModel = this.getModel();
        // Saiu no meio de uma edição e voltou: começa limpo.
        this._discard();
        oModel.metadataLoaded().then(
          function () {
            var sPath = oModel.createKey("/Players", { ID: sId });
            this.getView().bindElement({
              path: sPath,
              events: {
                dataRequested: this._setBusy.bind(this, true),
                dataReceived: function (oEvent) {
                  this._setBusy(false);
                  if (!oEvent.getParameter("data")) {
                    this.getRouter().getTargets().display("notFound");
                  }
                }.bind(this)
              }
            });
          }.bind(this)
        );
      },

      onEdit: function () {
        Messaging.removeAllMessages();
        this._oViewModel.setProperty("/editable", true);
      },

      onSave: function () {
        var oModel = this.getModel();
        this.byId("playerForm")
          .check()
          .then(
            function (aErrors) {
              if (aErrors.length) {
                return;
              }
              if (!oModel.hasPendingChanges()) {
                this._oViewModel.setProperty("/editable", false);
                return;
              }
              this._setBusy(true);
              oModel.submitChanges({
                groupId: "changes",
                success: function (oData) {
                  this._setBusy(false);
                  var sError = errors.batchMessage(oData, this.getText("error.generic"));
                  if (sError) {
                    // Continua editando com as alterações, para o admin corrigir.
                    MessageBox.error(sError);
                    return;
                  }
                  this._oViewModel.setProperty("/editable", false);
                  MessageToast.show(this.getText("player.saved"));
                  // Textos (Tipo, Posição) e colunas calculadas vêm do servidor.
                  this.getView().getElementBinding().refresh(true);
                }.bind(this),
                error: function (oError) {
                  this._setBusy(false);
                  this.showError(oError);
                }.bind(this)
              });
            }.bind(this)
          );
      },

      onCancel: function () {
        this._discard();
      },

      onGoList: function () {
        this.navTo("players");
      },

      _discard: function () {
        var oModel = this.getModel();
        if (oModel && oModel.hasPendingChanges()) {
          oModel.resetChanges();
        }
        Messaging.removeAllMessages();
        this._oViewModel.setProperty("/editable", false);
      },

      _setBusy: function (bBusy) {
        this.byId("page").setBusy(bBusy);
      }
    });
  }
);
