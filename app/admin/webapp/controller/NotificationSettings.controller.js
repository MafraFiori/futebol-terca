// Configurações → Notificações (issue #23): matriz tipo x canal editável na
// tabela e modelos de e-mail num diálogo (salvar, enviar teste, restaurar).
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "futebol/common/model/errors"
  ],
  function (BaseController, JSONModel, MessageBox, MessageToast, errors) {
    "use strict";

    return BaseController.extend("futebol.admin.controller.NotificationSettings", {
      onInit: function () {
        this._oViewModel = new JSONModel({ editingRules: false, dialogTitle: "" });
        this.setModel(this._oViewModel, "settingsView");
      },

      /** Envia o lote "changes"; resolve true se gravou tudo, false se o backend recusou algo. */
      _submit: function (oBusy) {
        var oModel = this.getModel();
        if (!oModel.hasPendingChanges()) {
          return Promise.resolve(true);
        }
        oBusy.setBusy(true);
        return new Promise(
          function (resolve) {
            oModel.submitChanges({
              groupId: "changes",
              success: function (oData) {
                oBusy.setBusy(false);
                var sError = errors.batchMessage(oData, this.getText("error.generic"));
                if (sError) {
                  MessageBox.error(sError);
                }
                resolve(!sError);
              }.bind(this),
              error: function (oError) {
                oBusy.setBusy(false);
                this.showError(oError);
                resolve(false);
              }.bind(this)
            });
          }.bind(this)
        );
      },

      // ---------------------------------------------------------------- regras

      onEditRules: function () {
        this._oViewModel.setProperty("/editingRules", true);
      },

      onSaveRules: function () {
        this._submit(this.byId("stRules")).then(
          function (bOk) {
            if (bOk) {
              this._oViewModel.setProperty("/editingRules", false);
              MessageToast.show(this.getText("notificationSettings.rulesSaved"));
            }
          }.bind(this)
        );
      },

      onCancelRules: function () {
        this.getModel().resetChanges(undefined, true);
        this._oViewModel.setProperty("/editingRules", false);
      },

      // ---------------------------------------------------------------- modelos

      onTemplatesUpdated: function (oEvent) {
        oEvent
          .getSource()
          .getItems()
          .forEach(function (oItem) {
            oItem.setType("Navigation");
          });
      },

      onTemplatePress: function (oEvent) {
        var oContext = oEvent.getParameter("listItem").getBindingContext();
        this._oContext = oContext;
        this._oViewModel.setProperty("/dialogTitle", this.getText("notificationSettings.dialogTitle", [oContext.getProperty("templateType_text")]));
        if (!this._pDialog) {
          this._pDialog = this.loadFragment({ name: "futebol.admin.view.EmailTemplateDialog" });
        }
        this._pDialog.then(function (oDialog) {
          oDialog.setBindingContext(oContext);
          oDialog.open();
        });
      },

      onSaveTemplate: function () {
        var oDialog = this.byId("templateDialog");
        this._submit(oDialog).then(
          function (bOk) {
            if (bOk) {
              oDialog.close();
              MessageToast.show(this.getText("notificationSettings.templateSaved"));
              this.byId("stTemplates").rebindTable();
            }
          }.bind(this)
        );
      },

      /** Salva o que foi digitado (o teste usa o modelo gravado) e manda o teste. */
      onSendTest: function () {
        var oDialog = this.byId("templateDialog");
        var sType = this._oContext.getProperty("templateType");
        this._submit(oDialog).then(
          function (bOk) {
            if (!bOk) {
              return;
            }
            oDialog.setBusy(true);
            this.callAction("EmailTemplates_sendTest", { templateType: sType }).then(
              function (sMessage) {
                oDialog.setBusy(false);
                MessageBox.information(sMessage);
              },
              function () {
                oDialog.setBusy(false);
              }
            );
          }.bind(this)
        );
      },

      onRestoreTemplate: function () {
        var sType = this._oContext.getProperty("templateType");
        var sRestore = this.getText("notificationSettings.restore");
        MessageBox.warning(this.getText("notificationSettings.restoreConfirm"), {
          actions: [sRestore, MessageBox.Action.CANCEL],
          emphasizedAction: sRestore,
          onClose: function (sAction) {
            if (sAction !== sRestore) {
              return;
            }
            var oModel = this.getModel();
            oModel.resetChanges([this._oContext.getPath()], true);
            this.callAction("EmailTemplates_restoreDefault", { templateType: sType }).then(
              function () {
                MessageToast.show(this.getText("notificationSettings.restored"));
                // Relê o modelo: o diálogo mostra o texto padrão na hora.
                oModel.read(this._oContext.getPath(), { groupId: "restore" });
                this.byId("stTemplates").rebindTable();
              }.bind(this),
              function () {}
            );
          }.bind(this)
        });
      },

      onCloseTemplate: function (oPromise) {
        this.byId("templateDialog").close();
        if (oPromise && typeof oPromise.resolve === "function") {
          oPromise.resolve();
        }
      },

      // Fechou sem salvar: desfaz o que foi digitado.
      onTemplateClosed: function () {
        if (this._oContext && this.getModel().hasPendingChanges()) {
          this.getModel().resetChanges([this._oContext.getPath()], true);
        }
      }
    });
  }
);
