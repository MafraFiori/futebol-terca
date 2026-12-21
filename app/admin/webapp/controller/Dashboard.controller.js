// Painel do admin (issue #24): lê DashboardKpis(1) a cada visita, monta o card
// do próximo jogo (vagas e quem confirmou) e carrega os gráficos depois. Cada
// card leva à tela filtrada: Pagamentos na aba certa, o evento, o Caixa, o jogador.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/core/format/NumberFormat",
    "sap/ui/core/format/DateFormat",
    "sap/ui/core/Lib",
    "sap/f/AvatarGroupItem"
  ],
  function (BaseController, JSONModel, Filter, FilterOperator, NumberFormat, DateFormat, Lib, AvatarGroupItem) {
    "use strict";

    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });
    var DAY = DateFormat.getDateInstance({ pattern: "EEE dd/MM", UTC: true });
    var WEEK_DAY = DateFormat.getDateInstance({ pattern: "dd/MM", UTC: true });
    var DAY_MS = 24 * 3600 * 1000;

    /** Hoje (meia-noite UTC), como o Edm.DateTime de data pura. */
    function today() {
      var oNow = new Date();
      return new Date(Date.UTC(oNow.getFullYear(), oNow.getMonth(), oNow.getDate()));
    }

    function hhmm(oTime) {
      if (!oTime || oTime.ms === undefined) {
        return "";
      }
      var iMin = Math.floor(oTime.ms / 60000);
      return String(Math.floor(iMin / 60)).padStart(2, "0") + ":" + String(iMin % 60).padStart(2, "0");
    }

    return BaseController.extend("futebol.admin.controller.Dashboard", {
      onInit: function () {
        this._oDash = new JSONModel({ busy: false, chartsReady: false });
        this.setModel(this._oDash, "dash");
        this.getRouter().getRoute("dashboard").attachPatternMatched(this._load, this);
        this._loadCharts();
      },

      onRefresh: function () {
        this._load();
        ["topList", "adoptionList", "feedbackList"].forEach(
          function (sId) {
            this.byId(sId).getBinding("items").refresh();
          }.bind(this)
        );
        ["scAttendance", "scOverdue", "scCashflowDash"].forEach(
          function (sId) {
            var oChart = this.byId(sId);
            if (oChart && oChart.isInitialised && oChart.isInitialised()) {
              oChart.rebindChart();
            }
          }.bind(this)
        );
      },

      _load: function () {
        var oModel = this.getModel();
        this._oDash.setProperty("/busy", true);
        oModel.metadataLoaded().then(
          function () {
            oModel.read("/DashboardKpis(1)", {
              success: function (oKpis) {
                this._oDash.setProperty("/busy", false); // antes: um erro ao montar não trava a tela
                this._show(oKpis);
              }.bind(this),
              error: function (oError) {
                this._oDash.setProperty("/busy", false);
                this.showError(oError);
              }.bind(this)
            });
          }.bind(this)
        );
      },

      _show: function (k) {
        var aWhen = [];
        if (k.nextEventDate) {
          aWhen.push(DAY.format(k.nextEventDate) + (hhmm(k.nextEventStartTime) ? " " + this.getText("dashboard.at", [hhmm(k.nextEventStartTime)]) : ""));
        }
        if (k.nextEventLocation) {
          aWhen.push(k.nextEventLocation);
        }
        this._oDash.setData(
          Object.assign({}, k, {
            when: aWhen.join(" · "),
            slotsText: k.totalSlots ? this.getText("dashboard.slots", [k.confirmedCount, k.totalSlots]) : String(k.confirmedCount),
            waitlistText: this.getText("dashboard.waitlist", [k.waitlistCount]),
            overdueText: k.overduePlayers ? this.getText("dashboard.overdueWho", [k.overduePlayers]) : this.getText("dashboard.overdueNone"),
            overdueFooter: this.getText("dashboard.overdueFooter", [k.overdueCharges]),
            dbExpiryText: this._dbExpiryText(k),
            playersText: this.getText("dashboard.activePlayers", [k.activePlayers])
          }),
          true
        );
        this._bindAvatars(k.nextEventId);
      },

      /** Banco gratuito perto de expirar (#37); vazio = ainda longe. */
      _dbExpiryText: function (k) {
        if (k.dbDaysLeft === null || k.dbDaysLeft === undefined) {
          return "";
        }
        return this.getText(k.dbDaysLeft > 0 ? "dashboard.dbExpires" : "dashboard.dbExpired", [k.dbDaysLeft, DAY.format(k.dbExpiresOn)]);
      },

      /** Quem confirmou no próximo jogo (AvatarGroup mostra os primeiros e "+N"). */
      _bindAvatars: function (sEventId) {
        var oGroup = this.byId("nextGameAvatars");
        if (!sEventId) {
          oGroup.unbindAggregation("items");
          return;
        }
        oGroup.bindAggregation("items", {
          path: "/Attendances",
          filters: [new Filter("event_ID", FilterOperator.EQ, sEventId), new Filter("status", FilterOperator.EQ, "CONFIRMED")],
          parameters: { select: "ID,playerName,playerNickname,photoUrl" },
          sorter: { path: "createdAt" },
          template: new AvatarGroupItem({
            src: "{photoUrl}",
            initials: { path: "playerName", formatter: this.formatter.initials },
            tooltip: "{= ${playerNickname} || ${playerName} }"
          })
        });
      },

      // ---------------------------------------------------------------- formatadores

      money: function (vAmount) {
        return MONEY.format(Number(vAmount) || 0);
      },

      moneyText: function (vAmount) {
        return vAmount === null || vAmount === undefined ? "" : "R$ " + MONEY.format(Number(vAmount) || 0);
      },

      // Piloto (#38)
      weekText: function (oStart, oEnd) {
        return oStart && oEnd ? this.getText("adoption.week", [WEEK_DAY.format(oStart), WEEK_DAY.format(oEnd)]) : "";
      },

      answeredText: function (iAnswered, iInvited, iRate) {
        return iInvited ? this.getText("adoption.answered", [iAnswered, iInvited, iRate]) : this.getText("adoption.noGame");
      },

      adoptionText: function (iPayments, iReceipts, iVotes, iVoters) {
        return this.getText("adoption.rest", [iPayments, iReceipts, iVotes, iVoters]);
      },

      feedbackWhen: function (oDate) {
        return oDate ? DateFormat.getDateTimeInstance({ pattern: "dd/MM HH:mm" }).format(oDate) : "";
      },

      onResolveFeedback: function (oEvent) {
        var sPath = oEvent.getSource().getParent().getBindingContext().getPath();
        this.getModel().update(sPath, { resolved: true }, {
          groupId: "actions",
          success: function () {
            this.byId("feedbackList").getBinding("items").refresh();
          }.bind(this),
          error: this.showError.bind(this)
        });
      },

      // ---------------------------------------------------------------- navegação (tela filtrada)

      onOpenNextGame: function () {
        var sId = this._oDash.getProperty("/nextEventId");
        if (sId) {
          this.navTo("eventDetail", { eventId: sId });
        } else {
          this.navTo("events");
        }
      },

      onOpenAwaiting: function () {
        this.navTo("payments", { "?query": { aba: "aguardando" } });
      },

      onOpenOverdue: function () {
        this.navTo("payments", { "?query": { aba: "vencidas" } });
      },

      onOpenCashflow: function () {
        this.navTo("cashflow");
      },

      onOpenPlayer: function (oEvent) {
        this.navTo("playerDetail", { playerId: oEvent.getParameter("listItem").getBindingContext().getProperty("ID") });
      },

      // ---------------------------------------------------------------- gráficos

      _loadCharts: function () {
        Lib.load({ name: "sap.viz" })
          .then(function () {
            return Lib.load({ name: "sap.chart" });
          })
          .then(
            function () {
              return this.loadFragment({ name: "futebol.admin.view.DashboardCharts" });
            }.bind(this)
          )
          .then(
            function (aCharts) {
              var oGrid = this.byId("chartGrid");
              [].concat(aCharts).forEach(function (oChart) {
                oChart.addStyleClass("ftDashChart");
                oGrid.addContent(oChart);
              });
              this._oDash.setProperty("/chartsReady", true);
            }.bind(this)
          )
          .catch(
            function (oError) {
              this._oDash.setProperty("/chartsReady", true);
              this.showError(oError);
            }.bind(this)
          );
      },

      onAttendanceChartInitialized: function () {
        this._shortChartDates(this.byId("scAttendance"), "eventDate");
      },

      /** Jogos dos últimos 3 meses e das próximas 2 semanas. */
      onBeforeRebindAttendance: function (oEvent) {
        var oToday = today();
        oEvent
          .getParameter("bindingParams")
          .filters.push(
            new Filter("eventDate", FilterOperator.BT, new Date(oToday.getTime() - 90 * DAY_MS), new Date(oToday.getTime() + 14 * DAY_MS))
          );
      },

      /** Só o que já venceu: em aberto com vencimento antes de hoje. */
      onBeforeRebindOverdue: function (oEvent) {
        oEvent.getParameter("bindingParams").filters.push(new Filter("dueDate", FilterOperator.LT, today()));
      },

      /** Últimos 12 meses do caixa. */
      onBeforeRebindCashflow: function (oEvent) {
        var oNow = new Date();
        var oFrom = new Date(Date.UTC(oNow.getFullYear(), oNow.getMonth() - 11, 1));
        var sFrom = oFrom.getUTCFullYear() + "-" + String(oFrom.getUTCMonth() + 1).padStart(2, "0");
        oEvent.getParameter("bindingParams").filters.push(new Filter("cashMonth", FilterOperator.GE, sFrom));
      }
    });
  }
);
