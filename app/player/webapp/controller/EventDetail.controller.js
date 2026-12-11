// Detalhe do evento para o jogador (issue #15). A rota traz o ID do evento
// (é o link das notificações, #/agenda/{eventId}); a linha de MyEvents do
// jogador é achada por ele e a página liga nela.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/f/AvatarGroupItem",
    "./presence"
  ],
  function (BaseController, JSONModel, Filter, FilterOperator, AvatarGroupItem, presence) {
    "use strict";

    return BaseController.extend("futebol.player.controller.EventDetail", {
      onInit: function () {
        this._oViewModel = new JSONModel({ goalkeepers: 0, outfield: 0 });
        this.setModel(this._oViewModel, "detailView");
        this.getRouter().getRoute("eventDetail").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function (oEvent) {
        this._sEventId = oEvent.getParameter("arguments").eventId;
        var oModel = this.getModel();
        this._setBusy(true);
        oModel.metadataLoaded().then(
          function () {
            oModel.read("/MyEvents", {
              filters: [new Filter("eventId", FilterOperator.EQ, this._sEventId)],
              urlParameters: { $select: "ID", $top: 1 },
              success: function (oData) {
                this._setBusy(false);
                var oRow = oData.results[0];
                if (!oRow) {
                  // Evento que não existe ou para o qual o jogador não foi chamado.
                  this.getRouter().getTargets().display("notFound");
                  return;
                }
                this.getView().bindElement({ path: oModel.createKey("/MyEvents", { ID: oRow.ID }) });
                this.getView().getElementBinding().refresh(true);
                this._loadPeople();
              }.bind(this),
              error: function (oError) {
                this._setBusy(false);
                this.showError(oError);
              }.bind(this)
            });
          }.bind(this)
        );
      },

      onConfirm: function () {
        presence.confirm(this, this._row()).then(this._afterAnswer.bind(this));
      },

      onDecline: function () {
        presence.decline(this, this._row()).then(this._afterAnswer.bind(this));
      },

      onGoAgenda: function () {
        this.navTo("agenda");
      },

      onBeforeRebindAttendees: function (oEvent) {
        oEvent.getParameter("bindingParams").filters.push(new Filter("eventId", FilterOperator.EQ, this._sEventId));
      },

      hint: function (sStatus, bCanConfirm, sConfirmHint, bWaitlist, bCanDecline, sDeclineHint) {
        return presence.hint({
          status: sStatus,
          canConfirm: bCanConfirm,
          confirmHint: sConfirmHint,
          confirmGoesToWaitlist: bWaitlist,
          canDecline: bCanDecline,
          declineHint: sDeclineHint
        });
      },

      /** Jogo: "Linha 10/14 · Goleiros 1/2". Outros: "3 vagas restantes" ou "8 confirmados". */
      spotsText: function (sCategory, iConfirmed, iTotal, iLeft, iOutfield, iOutfieldSlots, iKeepers, iKeeperSlots) {
        if (sCategory === "MATCH") {
          return this.getText("event.spotsByPosition", [iOutfield || 0, iOutfieldSlots || 0, iKeepers || 0, iKeeperSlots || 0]);
        }
        if (iTotal === null || iTotal === undefined) {
          return this.getText("event.confirmedNoLimit", [iConfirmed || 0]);
        }
        if (!iLeft) {
          return this.getText("event.full");
        }
        return this.getText(iLeft === 1 ? "event.spotLeft" : "event.spotsLeft", [iLeft]);
      },

      _afterAnswer: function () {
        this.getView().getElementBinding().refresh(true);
        this._loadPeople();
      },

      /** Avatares dos confirmados (goleiros e linha separados) e a lista com a fila. */
      _loadPeople: function () {
        this.getModel().read("/EventAttendees", {
          filters: [
            new Filter("eventId", FilterOperator.EQ, this._sEventId),
            new Filter("status", FilterOperator.EQ, "CONFIRMED")
          ],
          urlParameters: { $select: "ID,playerName,playerNickname,position" },
          success: function (oData) {
            var aKeepers = oData.results.filter(function (r) {
              return r.position === "GOALKEEPER";
            });
            var aOthers = oData.results.filter(function (r) {
              return r.position !== "GOALKEEPER";
            });
            // Fora de jogo, todo mundo vai num grupo só.
            if (this._row() && this._row().eventCategory !== "MATCH") {
              aOthers = oData.results;
              aKeepers = [];
            }
            this._fill("agGoalkeepers", aKeepers);
            this._fill("agOutfield", aOthers);
            this._oViewModel.setProperty("/goalkeepers", aKeepers.length);
            this._oViewModel.setProperty("/outfield", aOthers.length);
          }.bind(this)
        });
        var oTable = this.byId("stAttendees");
        if (oTable.isInitialised && oTable.isInitialised()) {
          oTable.rebindTable();
        } else {
          oTable.attachEventOnce("initialise", function () {
            oTable.rebindTable();
          });
        }
      },

      _fill: function (sId, aPeople) {
        var oGroup = this.byId(sId);
        oGroup.destroyItems();
        aPeople.forEach(
          function (oPerson) {
            var sName = oPerson.playerNickname || oPerson.playerName;
            oGroup.addItem(new AvatarGroupItem({ initials: this.formatter.initials(sName), tooltip: sName }));
          }.bind(this)
        );
      },

      _row: function () {
        var oContext = this.getView().getBindingContext();
        return oContext && oContext.getObject();
      },

      _setBusy: function (bBusy) {
        this.byId("page").setBusy(bBusy);
      }
    });
  }
);
