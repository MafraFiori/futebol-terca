// Início do jogador (issue #16): perfil (/Me), próximo jogo com Vou / Não vou
// e contagem regressiva, e os KPIs.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter",
    "sap/ui/core/format/DateFormat",
    "sap/ui/core/format/NumberFormat",
    "sap/f/AvatarGroupItem",
    "sap/ui/core/Lib",
    "./presence",
    "futebol/common/model/teams"
  ],
  function (BaseController, JSONModel, Filter, FilterOperator, Sorter, DateFormat, NumberFormat, AvatarGroupItem, Lib, presence, teams) {
    "use strict";

    // Um jogo que já começou continua no card até 3 h depois do início.
    var SHOW_AFTER_START_MS = 3 * 60 * 60 * 1000;
    var DAY_FORMAT = DateFormat.getDateInstance({ pattern: "EEEE, dd/MM", UTC: true });
    var DUE_FORMAT = DateFormat.getDateInstance({ pattern: "dd/MM/yyyy", UTC: true });
    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    return BaseController.extend("futebol.player.controller.Home", {
      onInit: function () {
        this._oViewModel = new JSONModel({ hasNext: false, countdown: "", people: 0, rated: false, chartReady: false });
        this.setModel(this._oViewModel, "homeView");
        this.setModel(new JSONModel({ teams: [] }), "teams");
        this.getRouter().getRoute("home").attachPatternMatched(this._onMatched, this);
      },

      onExit: function () {
        clearInterval(this._iTimer);
      },

      _onMatched: function () {
        var oModel = this.getModel();
        oModel.metadataLoaded().then(
          function () {
            var sId = this.getModel("session").getProperty("/id");
            this.getView().bindElement({ path: oModel.createKey("/Me", { ID: sId }) });
            // Voltou de outra tela: pendências, presença e votação podem ter mudado.
            this.getView().getElementBinding().refresh(true);
            this._loadNextGame();
            this._loadEvolution();
            // Pagou ou informou um pagamento em outra tela: a lista muda (#47).
            this.byId("homeCharges").getBinding("items").refresh(true);
          }.bind(this)
        );
      },

      /** Minha evolução (#46): só carrega as bibliotecas de gráfico se há nota. */
      _loadEvolution: function () {
        this.getModel().read("/MyMatchRatings/$count", {
          success: function (vCount) {
            this._oViewModel.setProperty("/rated", Number(vCount) > 0);
            if (!(Number(vCount) > 0)) {
              return;
            }
            if (!this._pChart) {
              this._pChart = this._createChart();
            } else {
              var oChart = this.byId("scEvolution");
              if (oChart && oChart.isInitialised && oChart.isInitialised()) {
                oChart.rebindChart();
              }
            }
          }.bind(this)
        });
      },

      _createChart: function () {
        return Lib.load({ name: "sap.viz" })
          .then(function () {
            return Lib.load({ name: "sap.chart" });
          })
          .then(
            function () {
              return this.loadFragment({ name: "futebol.player.view.EvolutionChart" });
            }.bind(this)
          )
          .then(
            function (oSmartChart) {
              this.byId("evolutionBox").addItem(oSmartChart);
            }.bind(this)
          )
          .catch(this.showError.bind(this))
          .finally(
            function () {
              this._oViewModel.setProperty("/chartReady", true);
            }.bind(this)
          );
      },

      /** Próximo evento aberto para o qual o jogador foi chamado. */
      _loadNextGame: function () {
        var oModel = this.getModel();
        oModel.read("/MyEvents", {
          filters: [
            new Filter("eventDate", FilterOperator.GE, presence.today()),
            new Filter({
              filters: [new Filter("eventStatus", FilterOperator.EQ, "OPEN"), new Filter("eventStatus", FilterOperator.EQ, "CLOSED")],
              and: false
            })
          ],
          sorters: [new Sorter("eventDate"), new Sorter("startTime")],
          urlParameters: { $select: "ID,eventId,startsAt,isGameDay,teamsPublished", $top: 5 },
          success: function (oData) {
            var iNow = Date.now();
            var oNext = oData.results.find(function (r) {
              return new Date(r.startsAt).getTime() + SHOW_AFTER_START_MS > iNow;
            });
            var oCard = this.byId("nextGameCard");
            this._oViewModel.setProperty("/hasNext", !!oNext);
            clearInterval(this._iTimer);
            this._loadTeams(oNext);
            if (!oNext) {
              oCard.unbindElement();
              return;
            }
            this._oNext = oNext;
            oCard.bindElement({ path: oModel.createKey("/MyEvents", { ID: oNext.ID }) });
            oCard.getElementBinding().refresh(true);
            this._tick();
            this._iTimer = setInterval(this._tick.bind(this), 30000);
            this._loadPeople(oNext.eventId);
          }.bind(this)
        });
      },

      /** Times de hoje (#31): só no dia e depois de publicados. */
      _loadTeams: function (oNext) {
        var oTeams = this.getModel("teams");
        if (!oNext || !oNext.isGameDay || !oNext.teamsPublished) {
          oTeams.setData({ teams: [] });
          return;
        }
        teams.load(this.getModel(), oNext.eventId, this.getModel("session").getProperty("/id")).then(
          function (aTeams) {
            oTeams.setData({ teams: aTeams });
          },
          function () {
            oTeams.setData({ teams: [] });
          }
        );
      },

      /** Avatares de quem já confirmou. */
      _loadPeople: function (sEventId) {
        this.getModel().read("/EventAttendees", {
          filters: [new Filter("eventId", FilterOperator.EQ, sEventId), new Filter("status", FilterOperator.EQ, "CONFIRMED")],
          urlParameters: { $select: "ID,playerName,playerNickname,photoUrl" },
          success: function (oData) {
            var oGroup = this.byId("nextAvatars");
            oGroup.destroyItems();
            oData.results.forEach(
              function (oPerson) {
                var sName = oPerson.playerNickname || oPerson.playerName;
                oGroup.addItem(new AvatarGroupItem({ src: oPerson.photoUrl, initials: this.formatter.initials(sName), tooltip: sName }));
              }.bind(this)
            );
            this._oViewModel.setProperty("/people", oData.results.length);
          }.bind(this)
        });
      },

      /** Nota em cada ponto e escala fixa de 0 a 5: a linha não exagera uma diferença pequena. */
      onChartInitialized: function () {
        this._shortChartDates(this.byId("scEvolution"), "eventDate").then(function (oChart) {
          oChart.setVizProperties({
            legend: { visible: false },
            valueAxis: { title: { visible: false } },
            categoryAxis: { title: { visible: false } },
            plotArea: { dataLabel: { visible: true }, primaryScale: { fixedRange: true, minValue: 0, maxValue: 5 } }
          });
        });
      },

      onBeforeRebindEvolution: function (oEvent) {
        oEvent.getParameter("bindingParams").sorter = [new Sorter("eventDate")];
      },

      /** "Começa em 2 dias e 3 h", "Começa em 45 min", "Começou". */
      _tick: function () {
        var iMs = new Date(this._oNext.startsAt).getTime() - Date.now();
        var sText;
        if (iMs <= 0) {
          sText = this.getText("home.started");
        } else {
          var iMin = Math.floor(iMs / 60000);
          var iDays = Math.floor(iMin / 1440);
          var iHours = Math.floor((iMin % 1440) / 60);
          var iMins = iMin % 60;
          if (iDays > 0) {
            sText = this.getText(iDays === 1 ? "home.inDay" : "home.inDays", [iDays, iHours]);
          } else if (iHours > 0) {
            sText = this.getText("home.inHours", [iHours, iMins]);
          } else {
            sText = this.getText("home.inMinutes", [Math.max(iMins, 1)]);
          }
        }
        this._oViewModel.setProperty("/countdown", sText);
      },

      onConfirm: function () {
        presence.confirm(this, this._nextRow()).then(this._loadNextGame.bind(this));
      },

      onDecline: function () {
        presence.decline(this, this._nextRow()).then(this._loadNextGame.bind(this));
      },

      onOpenNextGame: function () {
        if (this._oNext && this._oViewModel.getProperty("/hasNext")) {
          this.navTo("eventDetail", { eventId: this._oNext.eventId });
        }
      },

      onGameDay: function () {
        this.navTo("gameDay", { eventId: this._oNext.eventId });
      },

      onGoCharges: function () {
        this.navTo("charges");
      },

      onOpenCharge: function (oEvent) {
        this.navTo("chargeDetail", { chargeId: oEvent.getParameter("listItem").getBindingContext().getProperty("ID") });
      },

      onGoAgenda: function () {
        this.navTo("agenda");
      },

      onGoVoting: function () {
        this.navTo("voting");
      },

      onGoRankings: function () {
        this.navTo("rankings");
      },

      onGoProfile: function () {
        this.navTo("profile");
      },

      // ---------- Formatadores ----------

      /** "Terça-feira, 15/12 · 20h" (ou 20h30). */
      whenText: function (oDate, oTime) {
        if (!oDate) {
          return "";
        }
        var sDay = DAY_FORMAT.format(oDate);
        sDay = sDay.charAt(0).toUpperCase() + sDay.slice(1);
        if (!oTime || oTime.ms === undefined) {
          return sDay;
        }
        var iMin = Math.round(oTime.ms / 60000);
        var iH = Math.floor(iMin / 60);
        var iM = iMin % 60;
        return sDay + " · " + iH + "h" + (iM ? String(iM).padStart(2, "0") : "");
      },

      mapUrl: function (sLocation) {
        return sLocation ? "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(sLocation) : "";
      },

      money: function (vAmount) {
        return MONEY.format(Number(vAmount) || 0);
      },

      dueText: function (oDate, bOverdue) {
        return oDate ? this.getText(bOverdue ? "home.chargeOverdue" : "home.chargeDue", [DUE_FORMAT.format(oDate)]) : "";
      },

      ratingText: function (vRating, iGames) {
        var sRating = NumberFormat.getFloatInstance({ minFractionDigits: 1, maxFractionDigits: 1 }).format(Number(vRating) || 0);
        return this.getText("home.ratingIn", [sRating, iGames || 0]);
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

      _nextRow: function () {
        var oContext = this.byId("nextGameCard").getBindingContext();
        return oContext && oContext.getObject();
      }
    });
  }
);
