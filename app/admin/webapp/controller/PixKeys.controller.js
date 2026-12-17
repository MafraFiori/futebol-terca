// Chaves PIX (issue #21): lista, nova chave, edição no mesmo diálogo e exclusão.
// As regras (formato por tipo, chave em uso) ficam no servidor; aqui só se
// mostra o erro que ele devolver, no campo certo.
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

    return BaseController.extend("futebol.admin.controller.PixKeys", {
      onInit: function () {
        this._oViewModel = new JSONModel({ selected: false, dialogTitle: "" });
        this.setModel(this._oViewModel, "pixKeysView");
      },

      /** Exemplo de chave para o tipo escolhido. */
      keyExample: function (sType) {
        return sType ? this.getText("pixKeys.example." + sType) : "";
      },

      onUpdateFinished: function (oEvent) {
        oEvent
          .getSource()
          .getItems()
          .forEach(function (oItem) {
            oItem.setType("Active");
          });
        this._oViewModel.setProperty("/selected", !!oEvent.getSource().getSelectedItem());
      },

      onSelectionChange: function (oEvent) {
        this._oViewModel.setProperty("/selected", !!oEvent.getSource().getSelectedItem());
      },

      onNew: function () {
        var oContext = this.getModel().createEntry("/PixKeys", {
          groupId: "changes",
          properties: { keyType: "EMAIL", active: true }
        });
        this._open(oContext, this.getText("pixKeys.new"), true);
      },

      onItemPress: function (oEvent) {
        this._open(oEvent.getParameter("listItem").getBindingContext(), this.getText("pixKeys.edit"), false);
      },

      _open: function (oContext, sTitle, bNew) {
        this._oContext = oContext;
        this._bNew = bNew;
        this._oViewModel.setProperty("/dialogTitle", sTitle);
        if (!this._pDialog) {
          this._pDialog = this.loadFragment({ name: "futebol.admin.view.PixKeyDialog" });
        }
        this._pDialog.then(function (oDialog) {
          oDialog.setBindingContext(oContext);
          oDialog.open();
        });
      },

      onSave: function () {
        var oDialog = this.byId("pixKeyDialog");
        var oModel = this.getModel();
        this.byId("pixKeyForm")
          .check()
          .then(
            function (aErrors) {
              if (aErrors.length) {
                return;
              }
              if (!oModel.hasPendingChanges()) {
                oDialog.close();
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
                  this._oContext = null; // salvo: o afterClose não desfaz nada
                  oDialog.close();
                  MessageToast.show(this.getText("pixKeys.saved"));
                  this._refresh();
                }.bind(this),
                error: function (oError) {
                  oDialog.setBusy(false);
                  this.showError(oError);
                }.bind(this)
              });
            }.bind(this)
          );
      },

      onCancelDialog: function (oPromise) {
        this.byId("pixKeyDialog").close();
        if (oPromise && typeof oPromise.resolve === "function") {
          oPromise.resolve();
        }
      },

      // Fechou sem salvar: desfaz a nova linha ou o que foi digitado na edição.
      onDialogClosed: function () {
        if (this._oContext) {
          this.getModel().resetChanges([this._oContext.getPath()], false, this._bNew);
          this._oContext = null;
        }
      },

      onDelete: function () {
        var oItem = this.byId("tblPixKeys").getSelectedItem();
        if (!oItem) {
          return;
        }
        var oContext = oItem.getBindingContext();
        var sDelete = this.getText("pixKeys.delete");
        MessageBox.warning(this.getText("pixKeys.deleteConfirm", [oContext.getProperty("description")]), {
          actions: [sDelete, MessageBox.Action.CANCEL],
          emphasizedAction: sDelete,
          onClose: function (sAction) {
            if (sAction !== sDelete) {
              return;
            }
            this.getModel().remove(oContext.getPath(), {
              success: function () {
                MessageToast.show(this.getText("pixKeys.deleted"));
                this._refresh();
              }.bind(this),
              error: this.showError.bind(this)
            });
          }.bind(this)
        });
      },

      _refresh: function () {
        var oTable = this.byId("tblPixKeys");
        oTable.removeSelections(true);
        this._oViewModel.setProperty("/selected", false);
        this.byId("stPixKeys").rebindTable();
      }
    });
  }
);
