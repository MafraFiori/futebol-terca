// Detalhe do evento (issue #14): ObjectPage ligado a /Events(guid'...'),
// edição no grupo adiado "changes" e as actions publicar/cancelar; votação (#22).
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Messaging",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/core/format/DateFormat",
    "futebol/common/model/errors"
  ],
  function (BaseController, JSONModel, Messaging, MessageToast, MessageBox, Filter, FilterOperator, DateFormat, errors) {
    "use strict";

    var WHEN = DateFormat.getDateTimeInstance({ pattern: "dd/MM HH:mm" });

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
                    return;
                  }
                  // Notas da partida: o filtro depende do evento carregado.
                  var oRatings = this.byId("stRatings");
                  if (oRatings.isInitialised && oRatings.isInitialised()) {
                    oRatings.rebindTable();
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
        ["stAttendances", "stRatings"].forEach(
          function (sId) {
            var oTable = this.byId(sId);
            if (oTable.isInitialised && oTable.isInitialised()) {
              oTable.rebindTable();
            }
          }.bind(this)
        );
      },

      // ---------- Votação (#22) ----------

      /** "3 de 12 votaram · até 13/12 22:00" ou "Encerrada: 10 de 12 votaram". */
      votingText: function (iSubmitted, iTotal, oUntil, oClosed) {
        if (!oUntil) {
          return "";
        }
        if (oClosed) {
          return this.getText("event.votingClosed", [iSubmitted || 0, iTotal || 0]);
        }
        return this.getText("event.votingOpen", [iSubmitted || 0, iTotal || 0, WHEN.format(new Date(oUntil))]);
      },

      onOpenVoting: function () {
        var sAction = this.getText("event.openVoting");
        MessageBox.confirm(this.getText("event.confirmOpenVoting", [this._title()]), {
          title: sAction,
          actions: [sAction, MessageBox.Action.CANCEL],
          emphasizedAction: sAction,
          onClose: function (sChosen) {
            if (sChosen !== sAction) {
              return;
            }
            this.callAction("Events_openVoting", { ID: this._id() }).then(
              function (oResult) {
                this._refresh();
                MessageToast.show(this.getText("event.votingOpened", [oResult.voters]));
              }.bind(this),
              function () {} // o erro já apareceu
            );
          }.bind(this)
        });
      },

      onCloseVoting: function () {
        var sAction = this.getText("event.closeVoting");
        MessageBox.confirm(this.getText("event.confirmCloseVoting"), {
          title: sAction,
          actions: [sAction, MessageBox.Action.CANCEL],
          emphasizedAction: sAction,
          onClose: function (sChosen) {
            if (sChosen !== sAction) {
              return;
            }
            this.callAction("Events_closeVoting", { ID: this._id() }).then(
              function (oResult) {
                this._refresh();
                MessageToast.show(this.getText("event.votingClosedToast", [oResult.submitted, oResult.voters]));
              }.bind(this),
              function () {}
            );
          }.bind(this)
        });
      },

      onBeforeRebindRatings: function (oEvent) {
        var oContext = this.getView().getBindingContext();
        oEvent
          .getParameter("bindingParams")
          .filters.push(new Filter("event_ID", FilterOperator.EQ, oContext ? oContext.getProperty("ID") : "00000000-0000-0000-0000-000000000000"));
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
