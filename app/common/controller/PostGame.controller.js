// Gols do jogo (issue #32): lançar com assistência, confirmar, contestar, tirar e,
// para o organizador do dia ou o admin, corrigir. As regras (quem, prazo, limite,
// validação) estão no servidor (srv/lib/goals.js), que diz o que mostrar em
// cada gol. Nos dois apps, os dados vêm do PlayerService.
sap.ui.define(
  [
    "./BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter",
    "sap/ui/core/format/DateFormat",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
  ],
  function (BaseController, JSONModel, Filter, FilterOperator, Sorter, DateFormat, MessageBox, MessageToast) {
    "use strict";

    var DAY = DateFormat.getDateInstance({ pattern: "EEEE, d 'de' MMMM", UTC: true });
    var TIME = DateFormat.getTimeInstance({ pattern: "HH:mm", UTC: true });
    var WHEN = DateFormat.getDateTimeInstance({ pattern: "dd/MM 'às' HH:mm" });

    function emptyData(bHasVoting) {
      return {
        hasVoting: bHasVoting,
        game: {},
        people: [],
        scorers: [],
        goals: [],
        whenText: "",
        untilText: "",
        countText: "",
        form: { scorerId: "", count: 1, ownGoal: false, goals: [] },
        dispute: { reason: "" },
        correct: {}
      };
    }

    return BaseController.extend("futebol.common.controller.PostGame", {
      onInit: function () {
        this._bHasVoting = !!this.getRouter().getRoute("voting"); // só no app do jogador
        this._oPost = new JSONModel(emptyData(this._bHasVoting));
        this._oPost.setSizeLimit(500);
        this.setModel(this._oPost, "post");
        this.getRouter().getRoute("postGame").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function (oEvent) {
        var sEventId = oEvent.getParameter("arguments").eventId;
        if (sEventId !== this._sEventId) {
          this._oPost.setData(emptyData(this._bHasVoting));
        }
        this._sEventId = sEventId;
        this.byId("postGameTabs").setSelectedKey("goals");
        this.byId("page").setBusy(true);
        this._load();
      },

      onRefresh: function () {
        this._load();
      },

      onBack: function () {
        this.navTo("eventDetail", { eventId: this._sEventId });
      },

      onTab: function (oEvent) {
        if (oEvent.getParameter("item").getKey() === "voting") {
          this.navTo("voting");
        }
      },

      // ---------------------------------------------------------------- carregar

      _load: function () {
        var oModel = this._service();
        var sEventId = this._sEventId;
        var iRead = (this._iRead = (this._iRead || 0) + 1);
        var aFilters = [new Filter("eventId", FilterOperator.EQ, sEventId)];
        return oModel
          .metadataLoaded()
          .then(
            function () {
              return Promise.all([
                this._read(oModel.createKey("/PostGames", { ID: sEventId })),
                this._read("/PostGamePeople", { filters: aFilters, sorters: [new Sorter("name")] }),
                this._read("/GameGoals", { filters: aFilters, sorters: [new Sorter("createdAt")] })
              ]);
            }.bind(this)
          )
          .then(
            function (aData) {
              if (iRead === this._iRead) {
                this.byId("page").setBusy(false);
                this._show(aData[0], aData[1].results, aData[2].results);
              }
            }.bind(this),
            function (oError) {
              if (iRead !== this._iRead) {
                return;
              }
              this.byId("page").setBusy(false);
              if (String(oError.statusCode) === "404") {
                this.getRouter().getTargets().display("notFound");
                return;
              }
              this.showError(oError);
            }.bind(this)
          );
      },

      _show: function (oGame, aPeople, aGoals) {
        var sDay = oGame.eventDate ? DAY.format(oGame.eventDate) : "";
        aPeople.forEach(function (p) {
          p.label = [p.name, p.teamName, !p.player_ID && this.getText(p.invitedBy ? "gameDay.guestOf" : "gameDay.guest", [p.invitedBy])].filter(Boolean).join(" · ");
        }, this);
        // Quem está usando o app vem primeiro.
        var aScorers = aPeople
          .filter(function (p) {
            return p.canRecordFor;
          })
          .sort(function (a, b) {
            return Number(b.ID === oGame.myAttendanceId) - Number(a.ID === oGame.myAttendanceId);
          });
        var iValid = aGoals.filter(function (g) {
          return g.status === "VALID";
        }).length;
        var iWaiting = aGoals.filter(function (g) {
          return g.status === "PENDING" || g.status === "DISPUTED";
        }).length;
        var oForm = this._oPost.getProperty("/form");
        var bKeep = aScorers.some(function (p) {
          return p.ID === oForm.scorerId;
        });
        // Quem só organiza escolhe: ninguém vem marcado, para não lançar no nome errado.
        var bDefault = aScorers.length === 1 || (aScorers.length > 0 && aScorers[0].ID === oGame.myAttendanceId);
        this._oPost.setProperty("/", Object.assign({}, this._oPost.getData(), {
          game: oGame,
          people: aPeople,
          scorers: aScorers,
          goals: aGoals.map(this._goal, this),
          whenText: [sDay.charAt(0).toUpperCase() + sDay.slice(1), oGame.startTime ? TIME.format(new Date(oGame.startTime.ms)) : "", oGame.location]
            .filter(Boolean)
            .join(" · "),
          untilText: oGame.recordUntil ? this.getText("goals.until", [WHEN.format(oGame.recordUntil)]) : "",
          countText: this.getText(iWaiting ? "goals.countWaiting" : "goals.count", [iValid, iWaiting]),
          form: Object.assign({}, oForm, { scorerId: bKeep ? oForm.scorerId : bDefault ? aScorers[0].ID : "" })
        }));
        this._refreshForm();
      },

      _goal: function (oRow) {
        return Object.assign({}, oRow, {
          title: oRow.ownGoal ? this.getText("goals.ownGoal") : oRow.scorerName,
          detail: [
            oRow.assistantName && this.getText("goals.assistOf", [oRow.assistantName]),
            oRow.teamName,
            oRow.recordedByName && this.getText("goals.recordedBy", [oRow.recordedByName]),
            oRow.status === "PENDING" && this.getText(oRow.needsAdmin ? "goals.waitsAdmin" : "goals.waitsTeammate")
          ]
            .filter(Boolean)
            .join(" · "),
          // Validado depois de contestado: a contestação já foi resolvida.
          reason: oRow.disputeReason && oRow.status !== "VALID" ? this.getText("goals.disputeText", [oRow.disputeReason]) : ""
        });
      },

      /** Quem pode ter dado a assistência: o mesmo time, quando há times. */
      _assistantsOf: function (sScorerId) {
        var aPeople = this._oPost.getProperty("/people");
        var oScorer = aPeople.find(function (p) {
          return p.ID === sScorerId;
        });
        return aPeople.filter(function (p) {
          return oScorer && p.ID !== sScorerId && (!oScorer.team_ID || !p.team_ID || oScorer.team_ID === p.team_ID);
        });
      },

      // ---------------------------------------------------------------- lançar

      onFormChange: function () {
        this._refreshForm();
      },

      /** Um bloco por gol, mantendo as assistências já escolhidas que ainda valem. */
      _refreshForm: function () {
        var oForm = this._oPost.getProperty("/form");
        var aTeam = this._assistantsOf(oForm.scorerId);
        var aOld = oForm.goals;
        var aGoals = [];
        for (var i = 0; i < oForm.count; i++) {
          var oChosen = aOld[i] && this._chosen(aOld[i]);
          aGoals.push({
            label: this.getText(oForm.count > 1 ? "goals.assistFor" : "goals.assistForOne", [i + 1]),
            assistants: aTeam.map(this._assistant.bind(this, oChosen && oChosen.ID))
          });
        }
        this._oPost.setProperty("/form", Object.assign({}, oForm, { goals: aGoals, hasAssistants: aTeam.length > 0 }));
      },

      _assistant: function (sChosenId, oPerson) {
        return { ID: oPerson.ID, name: oPerson.name, photoUrl: oPerson.photoUrl, on: oPerson.ID === sChosenId, tooltip: this.getText("goals.assistOf", [oPerson.name]) };
      },

      _chosen: function (oGoal) {
        return oGoal.assistants.find(function (a) {
          return a.on;
        });
      },

      onAssistant: function (oEvent) {
        var oContext = oEvent.getSource().getBindingContext("post");
        var oPressed = oContext.getObject();
        var sGoal = oContext.getPath().replace(/\/assistants\/\d+$/, "");
        this._oPost.getProperty(sGoal).assistants.forEach(function (a) {
          a.on = a === oPressed ? !a.on : false;
        });
        this._oPost.refresh(true);
      },

      /** Um gol por chamada, em ordem; se um falhar, para e mostra o que entrou. */
      onRecord: function () {
        var oForm = this._oPost.getProperty("/form");
        var aResults = [];
        var aCalls = oForm.goals.map(function (oGoal) {
          var oChosen = !oForm.ownGoal && this._chosen(oGoal);
          var oParams = { eventId: this._sEventId, scorerId: oForm.scorerId, ownGoal: !!oForm.ownGoal };
          if (oChosen) {
            oParams.assistantId = oChosen.ID;
          }
          return oParams;
        }, this);
        aCalls
          .reduce(
            function (pBefore, oParams) {
              return pBefore.then(
                function () {
                  return this._call("recordGoal", oParams).then(function (oResult) {
                    aResults.push(oResult);
                  });
                }.bind(this)
              );
            }.bind(this),
            Promise.resolve()
          )
          .catch(function () {
            // callAction já mostrou o erro.
          })
          .then(
            function () {
              if (aResults.length) {
                MessageToast.show(this._recordedText(aResults));
              }
              // Deu erro no meio: ficam no formulário só os que faltaram.
              var aLeft = oForm.goals.slice(aResults.length);
              this._oPost.setProperty("/form", Object.assign({}, oForm, { count: Math.max(aLeft.length, 1), ownGoal: aLeft.length > 0 && oForm.ownGoal, goals: aLeft }));
              return this._load();
            }.bind(this)
          );
      },

      _recordedText: function (aResults) {
        var bAdmin = aResults.some(function (r) {
          return r.needsAdmin;
        });
        var bPending = aResults.some(function (r) {
          return r.status === "PENDING";
        });
        return this.getText(bAdmin ? "goals.savedAdmin" : bPending ? "goals.savedTeammate" : "goals.saved", [aResults.length]);
      },

      // ---------------------------------------------------------------- um gol da lista

      _goalOf: function (oEvent) {
        return oEvent.getSource().getBindingContext("post").getObject();
      },

      /** Chama a action, avisa e relê (também se deu erro: o gol pode ter mudado). */
      _act: function (sAction, oParams, sTextKey) {
        return this._call(sAction, oParams).then(
          function () {
            MessageToast.show(this.getText(sTextKey));
            this._load();
            return true;
          }.bind(this),
          function () {
            this._load();
            return false;
          }.bind(this)
        );
      },

      onConfirmGoal: function (oEvent) {
        this._act("confirmGoal", { goalId: this._goalOf(oEvent).ID }, "goals.confirmed");
      },

      onRemove: function (oEvent) {
        var oGoal = this._goalOf(oEvent);
        var sAction = this.getText("goals.remove");
        MessageBox.confirm(this.getText("goals.confirmRemove", [oGoal.title]), {
          title: sAction,
          actions: [sAction, MessageBox.Action.CANCEL],
          emphasizedAction: sAction,
          onClose: function (sChosen) {
            if (sChosen === sAction) {
              this._act("removeGoal", { goalId: oGoal.ID }, "goals.removed");
            }
          }.bind(this)
        });
      },

      onDispute: function (oEvent) {
        var oGoal = this._goalOf(oEvent);
        this._oPost.setProperty("/dispute", {
          goalId: oGoal.ID,
          reason: "",
          text: this.getText("goals.disputeHint", [[oGoal.title, oGoal.assistantName && this.getText("goals.assistOf", [oGoal.assistantName])].filter(Boolean).join(" · ")])
        });
        this._pDispute = this._pDispute || this.loadFragment({ name: "futebol.common.view.DisputeGoalDialog" });
        this._pDispute.then(function (oDialog) {
          oDialog.open();
        });
      },

      onDisputeSave: function () {
        var oDispute = this._oPost.getProperty("/dispute");
        this._act("disputeGoal", { goalId: oDispute.goalId, reason: oDispute.reason.trim() }, "goals.disputed").then(
          function () {
            this.byId("disputeDialog").close();
          }.bind(this)
        );
      },

      onDisputeCancel: function () {
        this.byId("disputeDialog").close();
      },

      // ---------------------------------------------------------------- organizador e admin

      onCorrect: function (oEvent) {
        var oGoal = this._goalOf(oEvent);
        var aPeople = this._oPost.getProperty("/people");
        this._oPost.setProperty("/correct", {
          goalId: oGoal.ID,
          status: oGoal.status,
          wasOwnGoal: !!oGoal.ownGoal,
          ownGoal: !!oGoal.ownGoal,
          scorerId: oGoal.scorer_ID || (aPeople[0] && aPeople[0].ID) || "",
          assistantId: oGoal.assistant_ID || "",
          assistants: [],
          reason: [oGoal.reason, oGoal.disputedByName && this.getText("goals.disputedBy", [oGoal.disputedByName])].filter(Boolean).join(" · ")
        });
        this.onCorrectChange();
        this._pCorrect = this._pCorrect || this.loadFragment({ name: "futebol.common.view.CorrectGoalDialog" });
        this._pCorrect.then(function (oDialog) {
          oDialog.open();
        });
      },

      /** Trocou quem marcou: a lista de assistência passa a ser a do time dele. */
      onCorrectChange: function () {
        var oCorrect = this._oPost.getProperty("/correct");
        var aAssistants = [{ ID: "", name: this.getText("goals.noAssist") }].concat(this._assistantsOf(oCorrect.scorerId));
        var bStill = aAssistants.some(function (a) {
          return a.ID === oCorrect.assistantId;
        });
        this._oPost.setProperty("/correct", Object.assign({}, oCorrect, { assistants: aAssistants, assistantId: bStill ? oCorrect.assistantId : "" }));
      },

      onGoalValid: function () {
        this._decide("VALID", "goals.validated");
      },

      onGoalReject: function () {
        this._decide("REJECTED", "goals.rejected");
      },

      _decide: function (sStatus, sTextKey) {
        var oCorrect = this._oPost.getProperty("/correct");
        var oParams = { goalId: oCorrect.goalId, status: sStatus, ownGoal: !!oCorrect.ownGoal };
        if (oCorrect.scorerId && !(oCorrect.ownGoal && oCorrect.wasOwnGoal)) {
          oParams.scorerId = oCorrect.scorerId;
        }
        if (oCorrect.assistantId && !oCorrect.ownGoal) {
          oParams.assistantId = oCorrect.assistantId;
        }
        this._act("correctGoal", oParams, sTextKey).then(
          function (bDone) {
            if (bDone) {
              this.byId("correctDialog").close();
            }
          }.bind(this)
        );
      },

      onCorrectCancel: function () {
        this.byId("correctDialog").close();
      }
    });
  }
);
