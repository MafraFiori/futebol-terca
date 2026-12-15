// Dia do jogo (issue #29): "Cheguei", a lista de chegada e, para quem organiza,
// marcar Chegou / Faltou e incluir quem apareceu. As regras (janela, permissão,
// cobrança, ordem) estão no servidor (srv/lib/game-day.js).
// Times (#31): sortear, trocar, publicar e mandar no WhatsApp (srv/lib/team-draw.js).
//
// A mesma tela roda nos dois apps e fala sempre com o PlayerService: no app do
// admin ele é o modelo "player" (BaseComponent).
sap.ui.define(
  [
    "./BaseController",
    "../model/teams",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter",
    "sap/ui/core/format/DateFormat",
    "sap/ui/core/format/NumberFormat",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
  ],
  function (BaseController, teams, JSONModel, Filter, FilterOperator, Sorter, DateFormat, NumberFormat, MessageBox, MessageToast) {
    "use strict";

    var REFRESH_MS = 30000;
    var DAY = DateFormat.getDateInstance({ pattern: "EEEE, d 'de' MMMM", UTC: true });
    var TIME = DateFormat.getTimeInstance({ pattern: "HH:mm", UTC: true });
    var PERCENT = NumberFormat.getFloatInstance({ minFractionDigits: 0, maxFractionDigits: 1 });
    // Ordem dos grupos da lista.
    var ARRIVED = 1;
    var EXPECTED = 2;
    var MISSED = 3;
    var WAITLIST = 4;
    var OTHERS = 5;
    var SECTION_KEYS = ["", "gameDay.sectionArrived", "gameDay.sectionExpected", "gameDay.sectionMissed", "gameDay.sectionWaitlist", "gameDay.sectionOthers"];

    return BaseController.extend("futebol.common.controller.GameDay", {
      onInit: function () {
        this._oDay = new JSONModel({ game: {}, people: [], invited: false, whenText: "", countText: "" });
        this._oDay.setSizeLimit(500);
        this.setModel(this._oDay, "day");
        var oArrived = new JSONModel({ players: [], hosts: [] });
        oArrived.setSizeLimit(500);
        this.setModel(oArrived, "arrived");
        this._oTeams = new JSONModel({ teams: [], canSwap: false, swapText: "", swapReady: false });
        this.setModel(this._oTeams, "teams");
        this._aSwap = []; // IDs escolhidos para a troca, na ordem do toque
        this.getRouter().getRoute("gameDay").attachPatternMatched(this._onMatched, this);
        // Fora da tela, para de atualizar.
        this.getView().addEventDelegate({ onBeforeHide: this._stop.bind(this) });
      },

      onExit: function () {
        this._stop();
      },

      _onMatched: function (oEvent) {
        var sEventId = oEvent.getParameter("arguments").eventId;
        if (sEventId !== this._sEventId) {
          this._oDay.setData({ game: {}, people: [], invited: false, whenText: "", countText: "" });
          this._oTeams.setData({ teams: [], canSwap: false, swapText: "", swapReady: false });
          this._aSwap = [];
        }
        this._sEventId = sEventId;
        this._stop();
        this._iTimer = setInterval(
          function () {
            if (!document.hidden) {
              this._load(true);
            }
          }.bind(this),
          REFRESH_MS
        );
        this.byId("page").setBusy(true);
        this._load();
      },

      _stop: function () {
        clearInterval(this._iTimer);
      },

      onRefresh: function () {
        this._load();
      },

      /** Lê o jogo e as pessoas. bQuiet: atualização automática, sem mostrar erro. */
      _load: function (bQuiet) {
        var oModel = this._service();
        var sEventId = this._sEventId;
        // Uma resposta antiga não sobrescreve a de uma leitura mais nova.
        var iRead = (this._iRead = (this._iRead || 0) + 1);
        return oModel
          .metadataLoaded()
          .then(
            function () {
              return Promise.all([
                this._read(oModel.createKey("/GameDays", { ID: sEventId })),
                this._read("/GameDayPeople", {
                  filters: [new Filter("eventId", FilterOperator.EQ, sEventId)],
                  sorters: [new Sorter("arrivalOrder"), new Sorter("name")]
                }),
                teams.load(oModel, sEventId, this.getModel("session").getProperty("/id"))
              ]);
            }.bind(this)
          )
          .then(
            function (aData) {
              if (iRead === this._iRead) {
                this.byId("page").setBusy(false);
                this._show(aData[0], aData[1].results);
                this._showTeams(aData[0], aData[1].results, aData[2]);
              }
            }.bind(this),
            function (oError) {
              if (iRead !== this._iRead) {
                return;
              }
              this.byId("page").setBusy(false);
              if (bQuiet) {
                return;
              }
              if (String(oError.statusCode) === "404") {
                this._stop();
                this.getRouter().getTargets().display("notFound");
                return;
              }
              this.showError(oError);
            }.bind(this)
          );
      },

      /** Modelo do PlayerService neste app. */
      _service: function () {
        return this.getModel("player") || this.getModel();
      },

      _call: function (sAction, oParams) {
        return this.callAction(sAction, oParams, { model: this.getModel("player") ? "player" : undefined });
      },

      _read: function (sPath, mParams) {
        return new Promise(
          function (resolve, reject) {
            this._service().read(sPath, Object.assign({ success: resolve, error: reject }, mParams));
          }.bind(this)
        );
      },

      _show: function (oGame, aRows) {
        var aPeople = aRows.map(this._person.bind(this, oGame));
        // Nos grupos, quem chegou vai pela ordem de chegada; os outros, pelo nome.
        aPeople.sort(function (a, b) {
          return a.section - b.section || (a.number || 0) - (b.number || 0) || a.name.localeCompare(b.name);
        });
        this._mCounts = {};
        aPeople.forEach(function (p) {
          this._mCounts[p.section] = (this._mCounts[p.section] || 0) + 1;
        }, this);
        var sDay = oGame.eventDate ? DAY.format(oGame.eventDate) : "";
        this._oDay.setData({
          game: oGame,
          people: aPeople,
          invited: !!oGame.myAttendanceId,
          whenText: [
            sDay.charAt(0).toUpperCase() + sDay.slice(1),
            oGame.startTime ? TIME.format(new Date(oGame.startTime.ms)) : "",
            oGame.location
          ]
            .filter(Boolean)
            .join(" · "),
          countText: this.getText("gameDay.count", [oGame.presentCount || 0, oGame.confirmedCount || 0]),
          canDrawNow: !!oGame.canDraw && !oGame.teamsPublished && (oGame.status === "OPEN" || oGame.status === "CLOSED"),
          balanceText: this.getText("teams.balance", [PERCENT.format(Number(oGame.balancePct) || 0)]),
          balanceState: Number(oGame.balancePct) < 5 ? "Success" : Number(oGame.balancePct) < 10 ? "Warning" : "Error",
          withoutTeamText: ""
        });
      },

      /** Times, quem chegou depois do sorteio e a escolha para a troca. */
      _showTeams: function (oGame, aRows, aTeams) {
        var bDraft = this._oDay.getProperty("/canDrawNow");
        var aIn = [];
        aTeams.forEach(function (t) {
          t.members.forEach(function (m) {
            aIn.push(m.ID);
          });
        });
        this._iWithoutTeam = aTeams.length
          ? aRows.filter(function (r) {
              return r.status === "CONFIRMED" && r.present === true && aIn.indexOf(r.ID) < 0;
            }).length
          : 0;
        if (bDraft && this._iWithoutTeam) {
          this._oDay.setProperty("/withoutTeamText", this.getText("teams.withoutTeam", [this._iWithoutTeam]));
        }
        this._oTeams.setData({ teams: aTeams, canSwap: bDraft, swapText: "", swapReady: false });
        // A atualização automática não pode perder o que a pessoa já tinha escolhido.
        this._aSwap = bDraft
          ? this._aSwap.filter(function (sId) {
              return aIn.indexOf(sId) >= 0;
            })
          : [];
        this._refreshSwap();
      },

      /** Linha da lista: grupo, texto de apoio e os botões que cabem a ela. */
      _person: function (oGame, oRow) {
        var bConfirmed = oRow.status === "CONFIRMED";
        var bManage = !!oGame.canCheckIn && (oGame.status === "OPEN" || oGame.status === "CLOSED");
        var iSection = OTHERS;
        if (bConfirmed) {
          iSection = oRow.present === true ? ARRIVED : oRow.present === false ? MISSED : EXPECTED;
        } else if (oRow.status === "WAITLIST") {
          iSection = WAITLIST;
        }
        var bWaitsTeam = bManage && !!oGame.teamsPublished && !oRow.team_ID;
        return {
          ID: oRow.ID,
          playerId: oRow.player_ID,
          name: oRow.name || "",
          section: iSection,
          status: oRow.status,
          present: oRow.present,
          number: iSection === ARRIVED ? oRow.arrivalOrder : null,
          mine: oRow.ID === oGame.myAttendanceId,
          detail: [
            oRow.position_text,
            !oRow.player_ID && (oRow.invitedBy ? this.getText("gameDay.guestOf", [oRow.invitedBy]) : this.getText("gameDay.guest")),
            iSection === OTHERS && oRow.status_text,
            oRow.teamName
          ]
            .filter(Boolean)
            .join(" · "),
          // Já num time publicado, a chegada não muda mais por aqui.
          canMark: bManage && bConfirmed && !oRow.team_ID,
          canInclude: bManage && !bConfirmed && !bWaitsTeam,
          canTeam: bWaitsTeam
        };
      },

      groupOf: function (oContext) {
        var iSection = oContext.getProperty("section");
        return { key: iSection, text: this.getText(SECTION_KEYS[iSection], [(this._mCounts && this._mCounts[iSection]) || 0]) };
      },

      // ---------------------------------------------------------------- jogador

      onArrived: function () {
        this._call("MyEvents_selfCheckIn", { ID: this._oDay.getProperty("/game/myAttendanceId") }).then(
          function (oResult) {
            MessageToast.show(this.getText("gameDay.arrivedToast", [oResult.arrivalOrder]));
            this._load();
          }.bind(this),
          this._load.bind(this, true) // a janela pode ter fechado: mostra o motivo
        );
      },

      // ---------------------------------------------------------------- times (#31)

      onDraw: function () {
        var bAgain = this._oTeams.getProperty("/teams").length > 0;
        var sText = bAgain ? this.getText("teams.confirmDrawAgain") : this.getText("teams.confirmDraw", [this._oDay.getProperty("/game/presentCount") || 0]);
        this._confirm(
          bAgain ? "teams.drawAgain" : "teams.draw",
          sText,
          function () {
            this._aSwap = [];
            this._act("drawTeams", { eventId: this._sEventId }, function (oResult) {
              return oResult.brokenConstraints ? this.getText("teams.drawnBroken", [oResult.brokenConstraints]) : this.getText("teams.drawn");
            });
          }.bind(this)
        );
      },

      onPublishTeams: function () {
        this._confirm(
          "teams.publish",
          this._iWithoutTeam ? this.getText("teams.confirmPublishLate", [this._iWithoutTeam]) : this.getText("teams.confirmPublish"),
          function () {
            this._act("publishTeams", { eventId: this._sEventId }, function (oResult) {
              return this.getText("teams.published", [oResult.notified]);
            });
          }.bind(this)
        );
      },

      onShareTeams: function () {
        teams.share(this, this._oDay.getProperty("/game"), this._oTeams.getProperty("/teams"));
      },

      /** Primeiro toque escolhe; o segundo, em outro time, forma o par. */
      onTeamMemberPress: function (oEvent) {
        var oMember = oEvent.getSource().getBindingContext("teams").getObject();
        if (!this._oTeams.getProperty("/canSwap")) {
          return;
        }
        var aKeep = this._selected().filter(function (m) {
          return m.teamId !== oMember.teamId; // no mesmo time, a escolha nova substitui
        });
        if (this._aSwap.indexOf(oMember.ID) >= 0) {
          this._aSwap = aKeep.map(function (m) {
            return m.ID; // tocou de novo: desfaz
          });
        } else {
          // Com um par formado, um terceiro time recomeça com o último escolhido.
          this._aSwap = aKeep
            .slice(-1)
            .map(function (m) {
              return m.ID;
            })
            .concat(oMember.ID);
        }
        this._refreshSwap();
      },

      onSwap: function () {
        var aPair = this._selected();
        this._aSwap = [];
        this._act("swapPlayers", { attendanceA: aPair[0].ID, attendanceB: aPair[1].ID }, function () {
          return this.getText("teams.swapped", [aPair[0].name, aPair[1].name]);
        });
      },

      onSwapCancel: function () {
        this._aSwap = [];
        this._refreshSwap();
      },

      /** Os escolhidos, na ordem do toque. */
      _selected: function () {
        var aAll = this._oTeams.getProperty("/teams").reduce(function (aList, t) {
          return aList.concat(t.members);
        }, []);
        return this._aSwap
          .map(function (sId) {
            return aAll.find(function (m) {
              return m.ID === sId;
            });
          })
          .filter(Boolean);
      },

      _refreshSwap: function () {
        var aPair = this._selected();
        var oData = this._oTeams.getData();
        oData.teams.forEach(function (t) {
          t.members.forEach(function (m) {
            m.selected = aPair.indexOf(m) >= 0;
          });
        });
        oData.swapReady = aPair.length === 2;
        oData.swapText = !aPair.length
          ? ""
          : aPair.length === 1
            ? this.getText("teams.swapFirst", [aPair[0].name])
            : this.getText("teams.swapBoth", [aPair[0].name, aPair[1].name]);
        this._oTeams.refresh(true);
      },

      // ---------------------------------------------------------------- organizador

      onMarkArrived: function (oEvent) {
        var oPerson = this._personOf(oEvent);
        if (oPerson.present !== true) {
          this._checkIn(oPerson, true);
        }
      },

      onMarkMissed: function (oEvent) {
        var oPerson = this._personOf(oEvent);
        if (oPerson.present === false) {
          return;
        }
        if (oPerson.present === true) {
          // Perde o lugar na ordem de chegada: confirma, para não ser um toque errado.
          this._confirm("gameDay.markMissed", this.getText("gameDay.confirmMissed", [oPerson.name]), this._checkIn.bind(this, oPerson, false));
          return;
        }
        this._checkIn(oPerson, false);
      },

      onInclude: function (oEvent) {
        var oPerson = this._personOf(oEvent);
        this._confirm("gameDay.include", this.getText("gameDay.confirmInclude", [oPerson.name]), this._checkIn.bind(this, oPerson, true));
      },

      onAddToTeam: function (oEvent) {
        var oPerson = this._personOf(oEvent);
        var sText = this.getText(oPerson.status === "CONFIRMED" ? "gameDay.confirmTeam" : "gameDay.confirmIncludeTeam", [oPerson.name]);
        this._confirm(
          "gameDay.addToTeam",
          sText,
          function () {
            this._act("addLatecomer", { attendanceId: oPerson.ID }, function (oResult) {
              return this.getText("gameDay.teamToast", [oPerson.name, oResult.teamName]);
            });
          }.bind(this)
        );
      },

      _checkIn: function (oPerson, bArrived) {
        this._act("checkIn", { attendanceId: oPerson.ID, arrived: bArrived }, function (oResult) {
          return bArrived
            ? this.getText("gameDay.markedArrived", [oPerson.name, oResult.arrivalOrder])
            : this.getText("gameDay.markedMissed", [oPerson.name]);
        });
      },

      /** Chama a action, conta o resultado e relê a lista (também se deu erro). */
      _act: function (sAction, oParams, fnText) {
        return this._call(sAction, oParams).then(
          function (oResult) {
            MessageToast.show(fnText.call(this, oResult));
            this._load();
            return true;
          }.bind(this),
          function () {
            this._load(true);
            return false;
          }.bind(this)
        );
      },

      _confirm: function (sActionKey, sText, fnYes) {
        var sAction = this.getText(sActionKey);
        MessageBox.confirm(sText, {
          title: sAction,
          actions: [sAction, MessageBox.Action.CANCEL],
          emphasizedAction: sAction,
          onClose: function (sChosen) {
            if (sChosen === sAction) {
              fnYes();
            }
          }
        });
      },

      _personOf: function (oEvent) {
        return oEvent.getSource().getBindingContext("day").getObject();
      },

      // ---------------------------------------------------------------- incluir quem apareceu

      onAddPlayer: function () {
        this._read("/GameDayPlayers", { sorters: [new Sorter("name")] }).then(
          function (oData) {
            var aCalled = this._oDay.getProperty("/people").map(function (p) {
              return p.playerId;
            });
            this.getModel("arrived").setProperty(
              "/players",
              oData.results.filter(function (p) {
                return aCalled.indexOf(p.ID) < 0;
              })
            );
            this._pPlayerDialog = this._pPlayerDialog || this.loadFragment({ name: "futebol.common.view.ArrivedPlayerDialog" });
            this._pPlayerDialog.then(function (oDialog) {
              oDialog.getBinding("items").filter([]);
              oDialog.open();
            });
          }.bind(this),
          this.showError.bind(this)
        );
      },

      onSearchPlayer: function (oEvent) {
        var sValue = oEvent.getParameter("value");
        oEvent.getParameter("itemsBinding").filter(
          sValue
            ? [
                new Filter({
                  filters: [new Filter("name", FilterOperator.Contains, sValue), new Filter("fullName", FilterOperator.Contains, sValue)],
                  and: false
                })
              ]
            : []
        );
      },

      onPlayerChosen: function (oEvent) {
        var oItem = oEvent.getParameter("selectedItem");
        if (!oItem) {
          return;
        }
        var oPlayer = oItem.getBindingContext("arrived").getObject();
        this._act("addArrivedPlayer", { eventId: this._sEventId, playerId: oPlayer.ID }, function (oResult) {
          return this.getText("gameDay.markedArrived", [oPlayer.name, oResult.arrivalOrder]);
        });
      },

      onAddGuest: function () {
        var aHosts = this._oDay
          .getProperty("/people")
          .filter(function (p) {
            return !!p.playerId && p.status === "CONFIRMED";
          })
          .map(function (p) {
            return { ID: p.playerId, name: p.name };
          })
          .sort(function (a, b) {
            return a.name.localeCompare(b.name);
          });
        if (this.getModel("session").getProperty("/isAdmin")) {
          aHosts.push({ ID: "", name: this.getText("gameDay.noCharge") });
        }
        if (!aHosts.length) {
          MessageBox.information(this.getText("gameDay.noHosts"));
          return;
        }
        Object.entries({ name: "", nameState: "None", phone: "", position: "OUTFIELD", hosts: aHosts, hostId: aHosts[0].ID }).forEach(function (a) {
          this.getModel("arrived").setProperty("/" + a[0], a[1]);
        }, this);
        this._pGuestDialog = this._pGuestDialog || this.loadFragment({ name: "futebol.common.view.ArrivedGuestDialog" });
        this._pGuestDialog.then(function (oDialog) {
          oDialog.open();
        });
      },

      onArrivedGuestNameChange: function () {
        this.getModel("arrived").setProperty("/nameState", "None");
      },

      onArrivedGuestSave: function () {
        var oModel = this.getModel("arrived");
        var oData = oModel.getData();
        var sName = oData.name.trim();
        if (!sName) {
          oModel.setProperty("/nameState", "Error");
          this.byId("arrivedGuestName").focus();
          return;
        }
        var oParams = { eventId: this._sEventId, name: sName, position: oData.position };
        if (oData.phone.trim()) {
          oParams.phone = oData.phone.trim();
        }
        if (oData.hostId) {
          oParams.hostId = oData.hostId;
        }
        this._act("addArrivedGuest", oParams, function (oResult) {
          return this.getText("gameDay.markedArrived", [sName, oResult.arrivalOrder]);
        }).then(
          function (bDone) {
            if (bDone) {
              this.byId("arrivedGuestDialog").close();
            }
          }.bind(this)
        );
      },

      onArrivedGuestCancel: function () {
        this.byId("arrivedGuestDialog").close();
      }
    });
  }
);
