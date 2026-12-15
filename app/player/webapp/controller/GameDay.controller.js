// Dia do jogo (issue #29): "Cheguei", a lista de chegada e, para quem organiza,
// marcar Chegou / Faltou e incluir quem apareceu. As regras (janela, permissão,
// cobrança, ordem) estão no servidor (srv/lib/game-day.js).
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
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

    var REFRESH_MS = 30000;
    var DAY = DateFormat.getDateInstance({ pattern: "EEEE, d 'de' MMMM", UTC: true });
    var TIME = DateFormat.getTimeInstance({ pattern: "HH:mm", UTC: true });
    // Ordem dos grupos da lista.
    var ARRIVED = 1;
    var EXPECTED = 2;
    var MISSED = 3;
    var WAITLIST = 4;
    var OTHERS = 5;
    var SECTION_KEYS = ["", "gameDay.sectionArrived", "gameDay.sectionExpected", "gameDay.sectionMissed", "gameDay.sectionWaitlist", "gameDay.sectionOthers"];

    return BaseController.extend("futebol.player.controller.GameDay", {
      onInit: function () {
        this._oDay = new JSONModel({ game: {}, people: [], invited: false, whenText: "", countText: "" });
        this._oDay.setSizeLimit(500);
        this.setModel(this._oDay, "day");
        var oArrived = new JSONModel({ players: [], hosts: [] });
        oArrived.setSizeLimit(500);
        this.setModel(oArrived, "arrived");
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
        var oModel = this.getModel();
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
                })
              ]);
            }.bind(this)
          )
          .then(
            function (aData) {
              if (iRead === this._iRead) {
                this.byId("page").setBusy(false);
                this._show(aData[0], aData[1].results);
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

      _read: function (sPath, mParams) {
        return new Promise(
          function (resolve, reject) {
            this.getModel().read(sPath, Object.assign({ success: resolve, error: reject }, mParams));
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
          countText: this.getText("gameDay.count", [oGame.presentCount || 0, oGame.confirmedCount || 0])
        });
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
        this.callAction("MyEvents_selfCheckIn", { ID: this._oDay.getProperty("/game/myAttendanceId") }).then(
          function (oResult) {
            MessageToast.show(this.getText("gameDay.arrivedToast", [oResult.arrivalOrder]));
            this._load();
          }.bind(this),
          this._load.bind(this, true) // a janela pode ter fechado: mostra o motivo
        );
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
        return this.callAction(sAction, oParams).then(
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
            this._pPlayerDialog = this._pPlayerDialog || this.loadFragment({ name: "futebol.player.view.ArrivedPlayerDialog" });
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
        this._pGuestDialog = this._pGuestDialog || this.loadFragment({ name: "futebol.player.view.ArrivedGuestDialog" });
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
