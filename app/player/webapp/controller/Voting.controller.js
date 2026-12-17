// Votação pós-jogo (issue #22; seção 6.5). Escolhe a cédula a mostrar (a mais
// recente ainda aberta e não enviada), liga a lista aos BallotItems dela e
// guarda as notas no grupo adiado "changes". Enviar: submitChanges (grava o
// rascunho) e depois submitVotes, que confere tudo no servidor (srv/lib/voting.js).
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter",
    "sap/ui/core/format/DateFormat",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "futebol/common/model/errors"
  ],
  function (BaseController, JSONModel, Filter, FilterOperator, Sorter, DateFormat, MessageBox, MessageToast, errors) {
    "use strict";

    var DAY = DateFormat.getDateInstance({ pattern: "EEE, dd/MM", UTC: true });
    var WHEN = DateFormat.getDateTimeInstance({ pattern: "dd/MM 'às' HH:mm" });
    var ENDING_SOON_MS = 3 * 3600 * 1000;

    return BaseController.extend("futebol.player.controller.Voting", {
      onInit: function () {
        this._oViewModel = new JSONModel({ state: "loading", ballot: null, mvpEnabled: true, statsEnabled: false, goalsOpen: false, percent: 0, progressText: "", countdown: "" });
        this.setModel(this._oViewModel, "votingView");
        this.getRouter().getRoute("voting").attachPatternMatched(this._load, this);
      },

      onExit: function () {
        clearInterval(this._iTimer);
      },

      initials: function (sName) {
        return this.formatter.initials(sName);
      },

      onGoHome: function () {
        this.navTo("home");
      },

      // ---------------------------------------------------------------- gols (#32)

      onTab: function (oEvent) {
        if (oEvent.getParameter("item").getKey() === "goals") {
          this.onGoGoals();
        }
      },

      /** Os gols do jogo em votação ou, sem cédula, do último que já começou. */
      onGoGoals: function () {
        if (this._sGameId) {
          this.navTo("postGame", { eventId: this._sGameId });
          return;
        }
        this.getModel().callFunction("/lastGame", {
          method: "GET",
          groupId: "actions",
          success: function (oData) {
            var sEventId = oData.lastGame && oData.lastGame.eventId;
            if (sEventId) {
              this.navTo("postGame", { eventId: sEventId });
              return;
            }
            this.byId("postGameTabs").setSelectedKey("voting");
            MessageToast.show(this.getText("goals.noGame"));
          }.bind(this),
          error: this.showError.bind(this)
        });
      },

      // ---------------------------------------------------------------- carregar

      _load: function () {
        var oModel = this.getModel();
        clearInterval(this._iTimer);
        this.byId("postGameTabs").setSelectedKey("voting");
        this._oViewModel.setProperty("/state", "loading");
        oModel.metadataLoaded().then(
          function () {
            Promise.all([this._read("/PublicSettings(1)", { $select: "ID,votingEnabled,mvpEnabled,anonymousVotes,statsEnabled" }), this._readBallots()]).then(
              function (aResults) {
                this._show(aResults[0], aResults[1]);
              }.bind(this),
              this.showError.bind(this)
            );
          }.bind(this)
        );
      },

      _read: function (sPath, mParams, aSorters) {
        var oModel = this.getModel();
        return new Promise(function (resolve, reject) {
          oModel.read(sPath, { urlParameters: mParams, sorters: aSorters, success: resolve, error: reject });
        });
      },

      _readBallots: function () {
        return this._read("/MyBallots", { $top: "10" }, [new Sorter("eventDate", true), new Sorter("startTime", true)]).then(function (oData) {
          return oData.results;
        });
      },

      /** Decide o que mostrar: a cédula, "votos enviados", "encerrou" ou "nenhuma". */
      _show: function (oSettings, aBallots) {
        this._oViewModel.setProperty("/mvpEnabled", oSettings.mvpEnabled !== false);
        this._oViewModel.setProperty("/statsEnabled", oSettings.statsEnabled !== false);
        if (oSettings.votingEnabled === false) {
          this._message("sapIllus-NoActivities", "voting.disabled", "voting.disabledHint");
          return;
        }
        var oOpen = aBallots.find(function (b) {
          return b.isOpen && !b.submittedAt;
        });
        var oLatest = oOpen || aBallots[0];
        this._sGameId = oLatest && oLatest.eventId;
        this._oViewModel.setProperty("/goalsOpen", !!oLatest && !!oLatest.isOpen); // a mesma janela
        if (!oLatest) {
          this._message("sapIllus-NoActivities", "voting.none", "voting.noneHint");
        } else if (oOpen && oOpen.blockedHint) {
          this._message("sapIllus-NoData", "voting.blocked", "voting.blockedHint", [oOpen.blockedHint]);
        } else if (oOpen) {
          this._showBallot(oOpen);
        } else if (oLatest.submittedAt && oLatest.isOpen) {
          this._message("sapIllus-SuccessHighFive", "voting.sent", "voting.sentHint", [WHEN.format(oLatest.votingOpenUntil)]);
        } else if (oLatest.submittedAt) {
          this._message("sapIllus-SuccessHighFive", "voting.closed", "voting.closedVoted");
        } else {
          this._message("sapIllus-NoData", "voting.closed", "voting.closedMissed", [oLatest.title]);
        }
      },

      _message: function (sIllustration, sTitleKey, sTextKey, aArgs) {
        this._oViewModel.setData(
          {
            state: "message",
            illustration: sIllustration,
            messageTitle: this.getText(sTitleKey),
            messageText: this.getText(sTextKey, aArgs)
          },
          true
        );
      },

      _showBallot: function (oBallot) {
        this._oBallot = oBallot;
        var sWhen = DAY.format(oBallot.eventDate);
        if (oBallot.startTime && oBallot.startTime.ms !== undefined) {
          var iMin = Math.floor(oBallot.startTime.ms / 60000);
          sWhen += " · " + String(Math.floor(iMin / 60)).padStart(2, "0") + ":" + String(iMin % 60).padStart(2, "0");
        }
        if (oBallot.location) {
          sWhen += " · " + oBallot.location;
        }
        this._oViewModel.setData({ state: "ballot", ballot: oBallot, when: sWhen }, true);

        var oBinding = this.byId("ballotList").getBinding("items");
        if (!this._bListening) {
          oBinding.attachDataReceived(this._updateProgress, this);
          this._bListening = true;
        }
        oBinding.filter([new Filter("ballot_ID", FilterOperator.EQ, oBallot.ID)]);
        if (oBinding.isSuspended()) {
          oBinding.resume();
        } else {
          oBinding.refresh(true);
        }
        this._tick();
        this._iTimer = setInterval(this._tick.bind(this), 30000);
      },

      /** "Encerra em 1 dia e 3 h"; amarelo nas últimas 3 h. */
      _tick: function () {
        var iMs = new Date(this._oBallot.votingOpenUntil).getTime() - Date.now();
        if (iMs <= 0) {
          clearInterval(this._iTimer);
          this._load(); // fechou com a tela aberta
          return;
        }
        var iMin = Math.floor(iMs / 60000);
        var iDays = Math.floor(iMin / 1440);
        var iHours = Math.floor((iMin % 1440) / 60);
        var sText;
        if (iDays > 0) {
          sText = this.getText(iDays === 1 ? "voting.endsInDay" : "voting.endsInDays", [iDays, iHours]);
        } else if (iHours > 0) {
          sText = this.getText("voting.endsInHours", [iHours, iMin % 60]);
        } else {
          sText = this.getText("voting.endsInMinutes", [Math.max(iMin, 1)]);
        }
        this._oViewModel.setProperty("/countdown", sText);
        this._oViewModel.setProperty("/endingSoon", iMs < ENDING_SOON_MS);
      },

      // ---------------------------------------------------------------- votar

      _contexts: function () {
        return this.byId("ballotList")
          .getItems()
          .map(function (oItem) {
            return oItem.getBindingContext();
          })
          .filter(Boolean);
      },

      /** "3 de 12 avaliados" e o Enviar só com 100%. */
      _updateProgress: function () {
        var aContexts = this._contexts();
        var iRated = aContexts.filter(function (c) {
          return Number(c.getProperty("rating")) >= 1;
        }).length;
        var iTotal = aContexts.length;
        this._oViewModel.setProperty("/percent", iTotal ? Math.round((iRated / iTotal) * 100) : 0);
        this._oViewModel.setProperty("/progressText", this.getText("voting.progress", [iRated, iTotal]));
      },

      onRate: function (oEvent) {
        // Tocar na mesma estrela zera no RatingIndicator: aqui isso é "sem nota".
        var oContext = oEvent.getSource().getBindingContext();
        if (!(Number(oContext.getProperty("rating")) >= 1)) {
          this.getModel().setProperty("rating", null, oContext);
        }
        this._updateProgress();
      },

      /** Só um craque por vez: marcar um desmarca o outro. */
      onMvp: function (oEvent) {
        var oSource = oEvent.getSource();
        if (!oEvent.getParameter("pressed")) {
          return;
        }
        var oModel = this.getModel();
        var oMine = oSource.getBindingContext();
        this._contexts().forEach(function (oContext) {
          if (oContext !== oMine && oContext.getProperty("mvp")) {
            oModel.setProperty("mvp", false, oContext);
          }
        });
      },

      onSubmit: function () {
        var sSend = this.getText("voting.submit");
        MessageBox.confirm(this.getText("voting.confirm"), {
          title: sSend,
          actions: [sSend, MessageBox.Action.CANCEL],
          emphasizedAction: sSend,
          onClose: function (sAction) {
            if (sAction === sSend) {
              this._submit();
            }
          }.bind(this)
        });
      },

      _submit: function () {
        var oModel = this.getModel();
        var oPage = this.byId("page");
        oPage.setBusy(true);
        // 1) grava o rascunho (as notas no grupo adiado); 2) envia a cédula.
        oModel.submitChanges({
          groupId: "changes",
          success: function (oData) {
            oPage.setBusy(false);
            var sError = errors.batchMessage(oData, this.getText("error.generic"));
            if (sError) {
              MessageBox.error(sError);
              return;
            }
            this.callAction("submitVotes", { ballotId: this._oBallot.ID }).then(
              function (oResult) {
                clearInterval(this._iTimer);
                this._message("sapIllus-SuccessHighFive", "voting.sent", "voting.sentHint", [WHEN.format(new Date(oResult.resultsAt))]);
              }.bind(this),
              function () {
                // callAction já mostrou o erro (ex.: faltou alguém, votação encerrou).
              }
            );
          }.bind(this),
          error: function (oError) {
            oPage.setBusy(false);
            this.showError(oError);
          }.bind(this)
        });
      }
    });
  }
);
