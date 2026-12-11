// Detalhe do evento (issue #14): ObjectPage ligado a /Events(guid'...'),
// edição no grupo adiado "changes" e as actions publicar/cancelar.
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

    return BaseController.extend("futebol.admin.controller.EventDetail", {
      onInit: function () {
        this._oViewModel = new JSONModel({ editable: false });
        this.setModel(this._oViewModel, "detailView");
        this.setModel(new JSONModel({ reason: "" }), "cancelDialog");
        this.setModel(Messaging.getMessageModel(), "message");
        Messaging.registerObject(this.getView(), true);
        this.getRouter().getRoute("eventDetail").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function (oEvent) {
        var sId = oEvent.getParameter("arguments").eventId;
        var oModel = this.getModel();
        this._discard();
        oModel.metadataLoaded().then(
          function () {
            var sPath = oModel.createKey("/Events", { ID: sId });
            // Veio da lista ou acabou de ser criado: status e campos copiados da
            // configuração podem estar desatualizados no modelo.
            var bCached = !!oModel.getObject(sPath);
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
            if (bCached) {
              this._refresh();
            }
          }.bind(this)
        );
      },

      onEdit: function () {
        Messaging.removeAllMessages();
        this._oViewModel.setProperty("/editable", true);
      },

      onSave: function () {
        var oModel = this.getModel();
        this.byId("eventForm")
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
                    MessageBox.error(sError);
                    return;
                  }
                  this._oViewModel.setProperty("/editable", false);
                  MessageToast.show(this.getText("event.saved"));
                  // O servidor pode ter ajustado o prazo de confirmação junto com a data.
                  this._refresh();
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
        this.navTo("events");
      },

      // ---------- Ciclo do evento ----------

      onPublish: function () {
        var sAction = this.getText("event.publish");
        MessageBox.confirm(this.getText("event.confirmPublish", [this._title()]), {
          title: sAction,
          actions: [sAction, MessageBox.Action.CANCEL],
          emphasizedAction: sAction,
          onClose: function (sChosen) {
            if (sChosen !== sAction) {
              return;
            }
            this.callAction("Events_publish", { ID: this._id() }).then(
              function (iInvited) {
                this._refresh();
                MessageToast.show(this.getText("event.published", [iInvited]));
              }.bind(this),
              function () {} // o erro já apareceu
            );
          }.bind(this)
        });
      },

      onCancelEvent: function () {
        this.getModel("cancelDialog").setProperty("/reason", "");
        if (!this._pCancelDialog) {
          this._pCancelDialog = this.loadFragment({ name: "futebol.admin.view.CancelEventDialog" });
        }
        this._pCancelDialog.then(function (oDialog) {
          oDialog.open();
        });
      },

      onConfirmCancel: function () {
        var sReason = (this.getModel("cancelDialog").getProperty("/reason") || "").trim();
        this.byId("cancelEventDialog").close();
        var oParams = { ID: this._id() };
        if (sReason) {
          oParams.reason = sReason;
        }
        this.callAction("Events_cancel", oParams).then(
          function () {
            this._refresh();
            MessageToast.show(this.getText("event.cancelled"));
          }.bind(this),
          function () {}
        );
      },

      onCloseCancelDialog: function () {
        this.byId("cancelEventDialog").close();
      },

      onCancelDialogClosed: function () {
        this.getModel("cancelDialog").setProperty("/reason", "");
      },

      onDelete: function () {
        var sAction = this.getText("event.delete");
        MessageBox.confirm(this.getText("event.confirmDelete", [this._title()]), {
          title: sAction,
          actions: [sAction, MessageBox.Action.CANCEL],
          emphasizedAction: sAction,
          onClose: function (sChosen) {
            if (sChosen !== sAction) {
              return;
            }
            this._setBusy(true);
            this.getModel().remove(this.getView().getBindingContext().getPath(), {
              groupId: "actions",
              success: function () {
                this._setBusy(false);
                MessageToast.show(this.getText("event.deleted"));
                this.navTo("events");
              }.bind(this),
              error: function (oError) {
                this._setBusy(false);
                this.showError(oError);
              }.bind(this)
            });
          }.bind(this)
        });
      },

      /** Recarrega o evento (status, botões, contagens) e a lista de presenças. */
      _refresh: function () {
        this.getView().getElementBinding().refresh(true);
        var oTable = this.byId("stAttendances");
        if (oTable.isInitialised && oTable.isInitialised()) {
          oTable.rebindTable();
        }
      },

      _id: function () {
        return this.getView().getBindingContext().getProperty("ID");
      },

      _title: function () {
        return this.getView().getBindingContext().getProperty("title");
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
