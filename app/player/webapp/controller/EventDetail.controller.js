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
    "./presence",
    "./guests",
    "futebol/common/model/teams"
  ],
  function (BaseController, JSONModel, Filter, FilterOperator, AvatarGroupItem, presence, guests, teams) {
    "use strict";

    return BaseController.extend("futebol.player.controller.EventDetail", {
      onInit: function () {
        this._oViewModel = new JSONModel({ goalkeepers: 0, outfield: 0 });
        this.setModel(this._oViewModel, "detailView");
        this.setModel(new JSONModel({ teams: [] }), "teams");
        this.getRouter().getRoute("eventDetail").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function (oEvent) {
        this._sEventId = oEvent.getParameter("arguments").eventId;
        var oModel = this.getModel();
        this.getModel("teams").setData({ teams: [] });
        this._setBusy(true);
        oModel.metadataLoaded().then(
          function () {
            oModel.read("/MyEvents", {
              filters: [new Filter("eventId", FilterOperator.EQ, this._sEventId)],
              urlParameters: { $select: "ID,teamsPublished", $top: 1 },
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
                this._bindGuests();
                this._loadTeams(oRow.teamsPublished);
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

      /** Times (#31): de um jogo com os times publicados, inclusive os passados. */
      _loadTeams: function (bPublished) {
        if (!bPublished) {
          return;
        }
        var sEventId = this._sEventId;
        teams.load(this.getModel(), sEventId, this.getModel("session").getProperty("/id")).then(
          function (aTeams) {
            if (sEventId === this._sEventId) {
              this.getModel("teams").setData({ teams: aTeams });
            }
          }.bind(this),
          function () {} // sem os times, o resto da página continua
        );
      },

      onShareTeams: function () {
        teams.share(this, this._row(), this.getModel("teams").getProperty("/teams"));
      },

      onGameDay: function () {
        this.navTo("gameDay", { eventId: this._sEventId });
      },

      onGoals: function () {
        this.navTo("postGame", { eventId: this._sEventId });
      },

      onGoAgenda: function () {
        this.navTo("agenda");
      },

      onBeforeRebindAttendees: function (oEvent) {
        oEvent.getParameter("bindingParams").filters.push(new Filter("eventId", FilterOperator.EQ, this._sEventId));
      },

      onGoCharges: function () {
        this.navTo("charges");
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

      spotsText: function () {
        return presence.spotsText.apply(null, [this].concat(Array.prototype.slice.call(arguments)));
      },

      _afterAnswer: function () {
        this.getView().getElementBinding().refresh(true);
        this._loadPeople();
        this._bindGuests();
      },

      // ---------------------------------------------------------------- convidados (#27)

      /** Meus convidados deste evento (a lista nasce suspensa, sem o filtro). */
      _bindGuests: function () {
        var oBinding = this.byId("guestList").getBinding("items");
        oBinding.filter([new Filter("eventId", FilterOperator.EQ, this._sEventId)]);
        if (oBinding.isSuspended()) {
          oBinding.resume();
        } else {
          oBinding.refresh(true);
        }
      },

      onAddGuest: function () {
        var oRow = this._row();
        guests.open(this, oRow).then(
          function (oModel) {
            this.setModel(oModel, "guest");
            if (!this._pGuestDialog) {
              this._pGuestDialog = this.loadFragment({ name: "futebol.player.view.GuestDialog" });
            }
            this._pGuestDialog.then(function (oDialog) {
              oDialog.open();
            });
          }.bind(this),
          function () {}
        );
      },

      onGuestWhereChange: function () {
        guests.refreshChoice(this.getModel("guest"));
      },

      onGuestNameChange: function () {
        this.getModel("guest").setProperty("/nameState", "None");
      },

      onGuestSave: function () {
        var oModel = this.getModel("guest");
        var oData = oModel.getData();
        if (!oData.name || !oData.name.trim()) {
          oModel.setProperty("/nameState", "Error");
          this.byId("guestName").focus();
          return;
        }
        guests.save(this, oData).then(
          function (aDone) {
            if (!aDone.length) {
              return; // o erro já apareceu; o diálogo fica aberto para corrigir
            }
            this.byId("guestDialog").close();
            this._afterAnswer();
            guests.report(this, oData.name.trim(), aDone);
          }.bind(this)
        );
      },

      onGuestCancel: function () {
        this.byId("guestDialog").close();
      },

      onGuestDialogClosed: function () {
        this.getModel("guest").setData({});
      },

      onRemoveGuest: function (oEvent) {
        var oGuest = oEvent.getParameter("listItem").getBindingContext().getObject();
        guests.remove(this, oGuest).then(this._afterAnswer.bind(this));
      },

      /** Avatares dos confirmados (goleiros e linha separados) e a lista com a fila. */
      _loadPeople: function () {
        this.getModel().read("/EventAttendees", {
          filters: [
            new Filter("eventId", FilterOperator.EQ, this._sEventId),
            new Filter("status", FilterOperator.EQ, "CONFIRMED")
          ],
          urlParameters: { $select: "ID,playerName,playerNickname,photoUrl,position" },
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
            oGroup.addItem(new AvatarGroupItem({ src: oPerson.photoUrl, initials: this.formatter.initials(sName), tooltip: sName }));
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
