// Nova despesa (issue #21), usada pelo Caixa e pela Prestação de contas do
// evento (#28, já com o evento preenchido). O diálogo é o NewExpenseDialog; o
// controller que o abre repassa os eventos do fragmento (onSaveNew...) para cá.
// O anexo vai pela rota PUT /expenses/:id/attachment, reduzido no navegador.
sap.ui.define(["sap/m/MessageBox", "sap/ui/model/json/JSONModel", "futebol/common/model/errors", "futebol/common/model/fileUpload"], function (
  MessageBox,
  JSONModel,
  errors,
  fileUpload
) {
  "use strict";

  function attachmentUrl(sExpenseId) {
    return "/expenses/" + encodeURIComponent(sExpenseId) + "/attachment";
  }

  return {
    attachmentUrl: attachmentUrl,

    /** Reduz e envia o anexo da despesa. */
    upload: function (sExpenseId, oFile) {
      return fileUpload.prepare(oFile).then(function (oBlob) {
        return fileUpload.put(attachmentUrl(sExpenseId), oBlob);
      });
    },

    /**
     * Abre o diálogo com uma despesa nova (hoje, categoria Quadra ou a do evento).
     * @param mOptions { eventId, eventTitle, category, onSaved }; com eventId, o evento fica fixo
     */
    open: function (oController, mOptions) {
      oController.setModel(new JSONModel({ eventTitle: (mOptions.eventId && mOptions.eventTitle) || "" }), "newExpense");
      var oNow = new Date();
      var oProperties = {
        category: mOptions.category || "COURT",
        // Edm.DateTime de data pura: meia-noite UTC do dia de hoje.
        expenseDate: new Date(Date.UTC(oNow.getFullYear(), oNow.getMonth(), oNow.getDate()))
      };
      if (mOptions.eventId) {
        oProperties.event_ID = mOptions.eventId;
      }
      oController._oNewExpense = {
        file: null,
        onSaved: mOptions.onSaved,
        context: oController.getModel().createEntry("/Expenses", { groupId: "changes", properties: oProperties })
      };
      if (!oController._pNewExpenseDialog) {
        oController._pNewExpenseDialog = oController.loadFragment({ name: "futebol.admin.view.NewExpenseDialog" });
      }
      return oController._pNewExpenseDialog.then(function (oDialog) {
        oController.byId("newExpenseFile").clear();
        oDialog.setBindingContext(oController._oNewExpense.context);
        oDialog.open();
      });
    },

    fileChosen: function (oController, oEvent) {
      oController._oNewExpense.file = (oEvent.getParameter("files") || [])[0] || null;
    },

    /** Grava (lote "changes"), envia o anexo se houver e chama onSaved. */
    save: function (oController) {
      var oDialog = oController.byId("newExpenseDialog");
      var oState = oController._oNewExpense;
      var that = this;
      oController
        .byId("newExpenseForm")
        .check()
        .then(function (aErrors) {
          if (aErrors.length) {
            return;
          }
          oDialog.setBusy(true);
          oController.getModel().submitChanges({
            groupId: "changes",
            success: function (oData) {
              var sError = errors.batchMessage(oData, oController.getText("error.generic"));
              if (sError) {
                oDialog.setBusy(false);
                MessageBox.error(sError);
                return;
              }
              var sId = oState.context.getProperty("ID");
              oState.context = null;
              var pUpload = oState.file
                ? that.upload(sId, oState.file).catch(function (oError) {
                    MessageBox.error(oController.getText("cashflow.attachFailed", [oError.i18nKey ? oController.getText(oError.i18nKey) : oError.message]));
                  })
                : Promise.resolve();
              pUpload.then(function () {
                oDialog.setBusy(false);
                oDialog.close();
                if (oState.onSaved) {
                  oState.onSaved(sId);
                }
              });
            },
            error: function (oError) {
              oDialog.setBusy(false);
              oController.showError(oError);
            }
          });
        });
    },

    cancel: function (oController, oPromise) {
      oController.byId("newExpenseDialog").close();
      if (oPromise && typeof oPromise.resolve === "function") {
        oPromise.resolve();
      }
    },

    /** Fechou sem salvar: descarta a entrada criada. */
    closed: function (oController) {
      var oState = oController._oNewExpense;
      if (oState && oState.context) {
        oController.getModel().resetChanges([oState.context.getPath()], false, true);
        oState.context = null;
      }
    }
  };
});
