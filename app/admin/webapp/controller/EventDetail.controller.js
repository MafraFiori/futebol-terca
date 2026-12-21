// Detalhe do evento (issue #14): ObjectPage ligado a /Events(guid'...'),
// edição no grupo adiado "changes" e as actions publicar/cancelar; votação (#22);
// Duplicar, Criar evento vinculado e capa (#25); fechar lista e faixas (#26);
// adicionar participante e tirar convidado (#27).
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Messaging",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter",
    "sap/ui/core/format/DateFormat",
    "sap/ui/core/format/NumberFormat",
    "futebol/common/model/errors",
    "futebol/common/model/fileUpload",
    "./splitCosts"
  ],
  function (BaseController, JSONModel, Messaging, MessageToast, MessageBox, Filter, FilterOperator, Sorter, DateFormat, NumberFormat, errors, fileUpload, splitCosts) {
    "use strict";

    var WHEN = DateFormat.getDateTimeInstance({ pattern: "dd/MM HH:mm" });
    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    return BaseController.extend("futebol.admin.controller.EventDetail", {
      onInit: function () {
        this._oViewModel = new JSONModel({ editable: false, duplicateDate: "", coverVersion: 0 });
        this.setModel(this._oViewModel, "detailView");
        this.setModel(new JSONModel({ reason: "" }), "cancelDialog");
        this.setModel(new JSONModel({ prices: [] }), "pricesDialog");
        this.setModel(new JSONModel({}), "participant");
        // Faixas do evento (#26): grupo adiado próprio, separado da edição do formulário.
        var oModel = this.getOwnerComponent().getModel();
        oModel.setDeferredGroups(oModel.getDeferredGroups().concat(["prices"]));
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
        this._oViewModel.setProperty("/guestSelected", false);
        var oAttendances = this.byId("tblAttendances");
        if (oAttendances) {
          oAttendances.removeSelections(true);
        }
        ["stAttendances", "stRatings", "stPrices"].forEach(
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

      // ---------- Duplicar e evento vinculado (#25) ----------

      onDuplicate: function () {
        // Padrão: uma semana depois do evento (o jogo de terça da semana seguinte).
        var oDate = this.getView().getBindingContext().getProperty("eventDate");
        var oNext = new Date(oDate.getTime() + 7 * 24 * 60 * 60 * 1000);
        this._oViewModel.setProperty("/duplicateDate", oNext.toISOString().slice(0, 10));
        if (!this._pDuplicateDialog) {
          this._pDuplicateDialog = this.loadFragment({ name: "futebol.admin.view.DuplicateEventDialog" });
        }
        this._pDuplicateDialog.then(function (oDialog) {
          oDialog.open();
        });
      },

      onConfirmDuplicate: function () {
        var sDay = this._oViewModel.getProperty("/duplicateDate");
        this.byId("duplicateDialog").close();
        this.callAction("Events_duplicate", { ID: this._id(), eventDate: new Date(sDay + "T00:00:00Z") }).then(
          function (sNewId) {
            MessageToast.show(this.getText("event.duplicated"));
            this.navTo("eventDetail", { eventId: sNewId });
          }.bind(this),
          function () {}
        );
      },

      onCloseDuplicate: function () {
        this.byId("duplicateDialog").close();
      },

      onCreateLinked: function () {
        if (!this._pLinkedDialog) {
          this._pLinkedDialog = this.loadFragment({ name: "futebol.admin.view.LinkedEventDialog" });
        }
        this._pLinkedDialog.then(function (oDialog) {
          oDialog.open();
        });
      },

      onConfirmLinked: function (oEvent) {
        var oItem = oEvent.getParameter("selectedItem");
        if (!oItem) {
          return;
        }
        this.callAction("Events_createLinkedEvent", { ID: this._id(), eventTypeId: oItem.getBindingContext().getProperty("ID") }).then(
          function (sNewId) {
            MessageToast.show(this.getText("event.linkedCreated"));
            this.navTo("eventDetail", { eventId: sNewId });
          }.bind(this),
          function () {}
        );
      },

      onOpenLinkedGame: function () {
        this.navTo("eventDetail", { eventId: this.getView().getBindingContext().getProperty("linkedGame_ID") });
      },

      // ---------- Fechar lista e faixas (#26) ----------

      onCloseList: function () {
        var oContext = this.getView().getBindingContext();
        var bSplit = oContext.getProperty("eventCategory") === "SOCIAL" && oContext.getProperty("chargeMode") === "SPLIT";
        var bLater = bSplit && oContext.getProperty("paymentTiming") === "AFTER"; // #39: a cobrança sai depois
        bSplit = bSplit && !bLater;
        var sAction = this.getText("event.closeList");
        MessageBox.confirm(this.getText(bSplit ? "event.confirmCloseSplit" : bLater ? "event.confirmCloseLater" : "event.confirmCloseList", [this._title()]), {
          title: sAction,
          actions: [sAction, MessageBox.Action.CANCEL],
          emphasizedAction: sAction,
          onClose: function (sChosen) {
            if (sChosen !== sAction) {
              return;
            }
            this.callAction("Events_closeList", { ID: this._id() }).then(
              function (oResult) {
                this._refresh();
                var sText = !bSplit
                  ? oResult.promoted
                    ? this.getText("event.listClosedPromoted", [oResult.promoted])
                    : this.getText("event.listClosed")
                  : oResult.splitAmount
                    ? this.getText("event.listClosedSplit", [MONEY.format(Number(oResult.splitAmount)), oResult.charges])
                    : this.getText("event.listClosedNobody");
                MessageToast.show(sText);
              }.bind(this),
              function () {}
            );
          }.bind(this)
        });
      },

      // ---------- Ratear custo (#39; splitCosts.js) ----------

      onSplitCosts: function () {
        splitCosts.open(this, this._refresh.bind(this));
      },

      onSplitSave: function () {
        splitCosts.save(this);
      },

      onSplitCancel: function () {
        splitCosts.close(this);
      },

      // ---------- Prestação de contas (#28) ----------

      onAccount: function () {
        this.navTo("eventAccount", { eventId: this._id() });
      },

      // ---------- Dia do jogo (#29) ----------

      onGameDay: function () {
        this.navTo("gameDay", { eventId: this._id() });
      },

      onGoals: function () {
        this.navTo("postGame", { eventId: this._id() });
      },

      onChooseOrganizer: function () {
        this._pOrganizerDialog = this._pOrganizerDialog || this.loadFragment({ name: "futebol.admin.view.OrganizerDialog" });
        this._pOrganizerDialog.then(
          function (oDialog) {
            this._filterOrganizers(oDialog.getBinding("items"), "");
            oDialog.open();
          }.bind(this)
        );
      },

      onSearchOrganizer: function (oEvent) {
        this._filterOrganizers(oEvent.getParameter("itemsBinding"), oEvent.getParameter("value"));
      },

      _filterOrganizers: function (oBinding, sValue) {
        oBinding.filter(sValue ? [new Filter({ path: "fullName", operator: FilterOperator.Contains, value1: sValue, caseSensitive: false })] : []);
      },

      onOrganizerChosen: function (oEvent) {
        var oItem = oEvent.getParameter("selectedItem");
        if (oItem) {
          var oPlayer = oItem.getBindingContext().getObject();
          this._setOrganizer({ playerId: oPlayer.ID }, this.getText("event.organizerSet", [oPlayer.nickname || oPlayer.fullName]));
        }
      },

      onClearOrganizer: function () {
        this._setOrganizer({}, this.getText("event.organizerRemoved"));
      },

      _setOrganizer: function (oParams, sDone) {
        this.callAction("Events_setOrganizer", Object.assign({ ID: this._id() }, oParams)).then(
          function () {
            this.getView().getElementBinding().refresh(true);
            MessageToast.show(sDone);
          }.bind(this),
          function () {}
        );
      },

      // ---------- Participantes e convidados (#27) ----------

      onAttendanceSelect: function (oEvent) {
        var oItem = oEvent.getParameter("listItem");
        var oRow = oItem && oItem.getSelected() ? oItem.getBindingContext().getObject() : null;
        var bGuest = !!oRow && !!oRow.isGuest && (oRow.status === "CONFIRMED" || oRow.status === "WAITLIST");
        this._oViewModel.setProperty("/guestSelected", bGuest);
      },

      onAddParticipant: function () {
        var oContext = this.getView().getBindingContext();
        var oModel = this.getModel();
        var bMatch = oContext.getProperty("eventCategory") === "MATCH";
        var bPerPerson = !bMatch && oContext.getProperty("chargeMode") === "PER_PERSON";
        var read = function (sPath, mParams) {
          return new Promise(function (resolve, reject) {
            oModel.read(sPath, Object.assign({ success: resolve, error: reject }, mParams));
          });
        };
        this._setBusy(true);
        Promise.all([
          read("/Players", {
            filters: [new Filter("status", FilterOperator.EQ, "ACTIVE")],
            sorters: [new Sorter("fullName")],
            urlParameters: { $select: "ID,fullName,nickname" }
          }),
          bPerPerson
            ? read("/EventPrices", {
                filters: [new Filter("event_ID", FilterOperator.EQ, this._id())],
                sorters: [new Sorter("sortOrder")],
                urlParameters: { $select: "ID,description,amount,forGuest" }
              })
            : Promise.resolve({ results: [] })
        ]).then(
          function (aData) {
            this._setBusy(false);
            var aHosts = [{ ID: "", label: this.getText("participant.noCharge") }].concat(
              aData[0].results.map(function (p) {
                return { ID: p.ID, label: p.nickname ? p.fullName + " (" + p.nickname + ")" : p.fullName };
              })
            );
            var aAll = aData[1].results;
            var aForGuest = aAll.filter(function (t) {
              return t.forGuest;
            });
            var aTiers = (aForGuest.length ? aForGuest : aAll).map(function (t) {
              return { ID: t.ID, label: t.description + " · R$ " + MONEY.format(Number(t.amount) || 0) };
            });
            this.getModel("participant").setData({
              name: "",
              nameState: "None",
              phone: "",
              position: "OUTFIELD",
              isMatch: bMatch,
              hosts: aHosts,
              hostId: "",
              tiers: aTiers,
              tierId: aTiers.length ? aTiers[0].ID : null,
              showTiers: aTiers.length > 1
            });
            if (!this._pParticipantDialog) {
              this._pParticipantDialog = this.loadFragment({ name: "futebol.admin.view.ParticipantDialog" });
            }
            this._pParticipantDialog.then(function (oDialog) {
              oDialog.open();
            });
          }.bind(this),
          function (oError) {
            this._setBusy(false);
            this.showError(oError);
          }.bind(this)
        );
      },

      onParticipantNameChange: function () {
        this.getModel("participant").setProperty("/nameState", "None");
      },

      onSaveParticipant: function () {
        var oModel = this.getModel("participant");
        var oData = oModel.getData();
        var sName = (oData.name || "").trim();
        if (!sName) {
          oModel.setProperty("/nameState", "Error");
          this.byId("participantName").focus();
          return;
        }
        var oParams = { ID: this._id(), name: sName, position: oData.isMatch ? oData.position : "OUTFIELD" };
        if (oData.phone && oData.phone.trim()) {
          oParams.phone = oData.phone.trim();
        }
        if (oData.hostId) {
          oParams.hostId = oData.hostId;
        }
        if (oData.tierId && oData.tiers.length) {
          oParams.priceTierId = oData.tierId;
        }
        this.callAction("Events_addParticipant", oParams).then(
          function (oResult) {
            this.byId("participantDialog").close();
            this._refresh();
            MessageToast.show(
              oResult.status === "WAITLIST"
                ? this.getText("participant.waitlisted", [sName, oResult.waitlistPosition])
                : oResult.chargeId
                  ? this.getText("participant.charged", [sName, MONEY.format(Number(oResult.chargeAmount) || 0)])
                  : this.getText("participant.added", [sName])
            );
          }.bind(this),
          function () {}
        );
      },

      onCloseParticipant: function () {
        this.byId("participantDialog").close();
      },

      onRemoveGuest: function () {
        var oItem = this.byId("tblAttendances").getSelectedItem();
        if (!oItem) {
          return;
        }
        var oRow = oItem.getBindingContext().getObject();
        var sAction = this.getText("participant.removeGuest");
        MessageBox.confirm(this.getText("participant.confirmRemove", [oRow.guestName]), {
          title: sAction,
          actions: [sAction, MessageBox.Action.CANCEL],
          emphasizedAction: sAction,
          onClose: function (sChosen) {
            if (sChosen !== sAction) {
              return;
            }
            this.callAction("Attendances_removeGuest", { ID: oRow.ID }).then(
              function () {
                this._refresh();
                MessageToast.show(this.getText("participant.removed", [oRow.guestName]));
              }.bind(this),
              function () {}
            );
          }.bind(this)
        });
      },

      onEditPrices: function () {
        var oModel = this.getModel();
        this._setBusy(true);
        oModel.read(this.getView().getBindingContext().getPath() + "/prices", {
          groupId: "actions",
          urlParameters: { $orderby: "sortOrder" },
          success: function (oData) {
            this._setBusy(false);
            this._aOldPrices = oData.results;
            this.getModel("pricesDialog").setProperty(
              "/prices",
              oData.results.map(function (p) {
                return { ID: p.ID, description: p.description, amount: Number(p.amount), forGuest: !!p.forGuest };
              })
            );
            if (!this._pPricesDialog) {
              this._pPricesDialog = this.loadFragment({ name: "futebol.admin.view.EventPricesDialog" });
            }
            this._pPricesDialog.then(function (oDialog) {
              oDialog.open();
            });
          }.bind(this),
          error: function (oError) {
            this._setBusy(false);
            this.showError(oError);
          }.bind(this)
        });
      },

      onAddEventPrice: function () {
        var oPrices = this.getModel("pricesDialog");
        oPrices.setProperty("/prices", oPrices.getProperty("/prices").concat([{ description: "", amount: 0, forGuest: false }]));
      },

      onRemoveEventPrice: function (oEvent) {
        var oPrices = this.getModel("pricesDialog");
        var iIndex = Number(oEvent.getSource().getBindingContext("pricesDialog").getPath().split("/").pop());
        var aPrices = oPrices.getProperty("/prices").slice();
        aPrices.splice(iIndex, 1);
        oPrices.setProperty("/prices", aPrices);
      },

      /**
       * Grava só o que mudou, num $batch atômico (grupo "prices"): faixa nova é
       * criada, a que saiu é apagada e a alterada é atualizada pelo ID, porque
       * as presenças apontam para a faixa escolhida.
       */
      onSavePrices: function () {
        var oModel = this.getModel();
        var oDialog = this.byId("eventPricesDialog");
        var aPrices = this.getModel("pricesDialog").getProperty("/prices");
        if (
          aPrices.some(function (p) {
            return !(p.description || "").trim();
          })
        ) {
          MessageBox.error(this.getText("prices.missingName"));
          return;
        }
        var sEventId = this._id();
        var aKept = [];
        var iChanges = 0;
        aPrices.forEach(function (p, i) {
          var oData = { description: p.description.trim(), amount: (Number(p.amount) || 0).toFixed(2), forGuest: !!p.forGuest, sortOrder: i + 1 };
          if (!p.ID) {
            oModel.create("/EventPrices", Object.assign({ event_ID: sEventId }, oData), { groupId: "prices" });
            iChanges++;
            return;
          }
          aKept.push(p.ID);
          var oOld = this._aOldPrices.find(function (o) {
            return o.ID === p.ID;
          });
          if (
            oOld.description !== oData.description ||
            Number(oOld.amount).toFixed(2) !== oData.amount ||
            !!oOld.forGuest !== oData.forGuest ||
            oOld.sortOrder !== oData.sortOrder
          ) {
            oModel.update(oModel.createKey("/EventPrices", { ID: p.ID }), oData, { groupId: "prices" });
            iChanges++;
          }
        }, this);
        this._aOldPrices.forEach(function (o) {
          if (aKept.indexOf(o.ID) < 0) {
            oModel.remove(oModel.createKey("/EventPrices", { ID: o.ID }), { groupId: "prices" });
            iChanges++;
          }
        });
        if (!iChanges) {
          oDialog.close();
          return;
        }
        oDialog.setBusy(true);
        oModel.submitChanges({
          groupId: "prices",
          success: function (oData) {
            oDialog.setBusy(false);
            var sError = errors.batchMessage(oData, this.getText("error.generic"));
            if (sError) {
              MessageBox.error(sError);
              return;
            }
            oDialog.close();
            MessageToast.show(this.getText("event.pricesSaved"));
            this._refresh();
          }.bind(this),
          error: function (oError) {
            oDialog.setBusy(false);
            this.showError(oError);
          }.bind(this)
        });
      },

      onCancelPrices: function (oPromise) {
        this.byId("eventPricesDialog").close();
        if (oPromise && typeof oPromise.resolve === "function") {
          oPromise.resolve();
        }
      },

      // ---------- Capa (#25) ----------

      /** O número muda a cada envio: o navegador não reaproveita a imagem antiga. */
      coverUrl: function (sId, iVersion) {
        return sId ? "/events/" + encodeURIComponent(sId) + "/cover?v=" + (iVersion || 0) : "";
      },

      onCoverChange: function (oEvent) {
        var oFile = oEvent.getParameter("files") && oEvent.getParameter("files")[0];
        oEvent.getSource().clear();
        if (!oFile) {
          return;
        }
        var sUrl = "/events/" + encodeURIComponent(this._id()) + "/cover";
        this._setBusy(true);
        fileUpload
          .prepare(oFile)
          .then(function (oBlob) {
            return fileUpload.put(sUrl, oBlob);
          })
          .then(
            function () {
              MessageToast.show(this.getText("event.coverSaved"));
              this._coverChanged();
            }.bind(this)
          )
          .catch(
            function (oError) {
              MessageBox.error(oError.i18nKey ? this.getText(oError.i18nKey) : oError.message);
            }.bind(this)
          )
          .finally(this._setBusy.bind(this, false));
      },

      onCoverWrongType: function () {
        MessageBox.error(this.getText("wizard.coverWrongType"));
      },

      onRemoveCover: function () {
        var sUrl = "/events/" + encodeURIComponent(this._id()) + "/cover";
        this._setBusy(true);
        fetch(sUrl, { method: "DELETE", credentials: "same-origin" })
          .then(
            function (oResponse) {
              if (!oResponse.ok) {
                throw new Error(this.getText("error.generic"));
              }
              MessageToast.show(this.getText("event.coverRemoved"));
              this._coverChanged();
            }.bind(this)
          )
          .catch(
            function (oError) {
              MessageBox.error(oError.message);
            }.bind(this)
          )
          .finally(this._setBusy.bind(this, false));
      },

      _coverChanged: function () {
        this._oViewModel.setProperty("/coverVersion", this._oViewModel.getProperty("/coverVersion") + 1);
        this.getView().getElementBinding().refresh(true);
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
