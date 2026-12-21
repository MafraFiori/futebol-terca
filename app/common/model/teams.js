// Times do jogo (issue #31): leitura e texto do WhatsApp. Usado pelo Dia do jogo
// (dos dois apps), pelo Início e pelo detalhe do evento. Quem pode ver é o
// servidor que decide: rascunho de sorteio só chega para quem pode sortear.
sap.ui.define(
  ["sap/ui/model/Filter", "sap/ui/model/FilterOperator", "sap/ui/model/Sorter", "sap/ui/core/format/DateFormat"],
  function (Filter, FilterOperator, Sorter, DateFormat) {
    "use strict";

    var DAY = DateFormat.getDateInstance({ pattern: "EEEE, dd/MM", UTC: true });
    var TIME = DateFormat.getTimeInstance({ pattern: "HH:mm", UTC: true });

    function read(oModel, sPath, sEventId, aSorters) {
      return new Promise(function (resolve, reject) {
        oModel.read(sPath, {
          filters: [new Filter("eventId", FilterOperator.EQ, sEventId)],
          sorters: aSorters,
          success: function (oData) {
            resolve(oData.results);
          },
          error: reject
        });
      });
    }

    return {
      /**
       * @param {sap.ui.model.odata.v2.ODataModel} oModel modelo do PlayerService
       * @param {string} sPlayerId quem está usando o app (destaca o próprio time)
       * @returns {Promise<object[]>} times com os jogadores, goleiro primeiro
       */
      load: function (oModel, sEventId, sPlayerId) {
        return Promise.all([
          read(oModel, "/GameDayTeams", sEventId, [new Sorter("number")]),
          read(oModel, "/GameDayTeamMembers", sEventId, [new Sorter("arrivalOrder")])
        ]).then(function (aData) {
          return aData[0].map(function (oTeam) {
            var aMembers = aData[1]
              .filter(function (m) {
                return m.team_ID === oTeam.ID;
              })
              .map(function (m) {
                return {
                  ID: m.ID,
                  teamId: oTeam.ID,
                  name: m.name || "",
                  photoUrl: m.photoUrl,
                  keeper: m.position === "GOALKEEPER",
                  rotating: !!m.rotatingGoalkeeper,
                  mine: !!m.player_ID && m.player_ID === sPlayerId,
                  selected: false
                };
              });
            aMembers.sort(function (a, b) {
              return Number(b.keeper) - Number(a.keeper); // estável: mantém a chegada
            });
            return {
              ID: oTeam.ID,
              name: oTeam.name || String(oTeam.number),
              bib: (oTeam.color || "").toLowerCase(),
              standby: !!oTeam.standby,
              avgStrength: Number(oTeam.avgStrength) || 0,
              mine: aMembers.some(function (m) {
                return m.mine;
              }),
              members: aMembers
            };
          });
        });
      },

      /** Texto pronto, no formato do WhatsApp (*negrito*). Não leva notas nem forças. */
      shareText: function (oController, oGame, aTeams) {
        var sWhen = [oGame.eventDate && DAY.format(oGame.eventDate), oGame.startTime && TIME.format(new Date(oGame.startTime.ms)), oGame.location]
          .filter(Boolean)
          .join(" · ");
        var aBlocks = aTeams.map(function (t) {
          var aLines = t.members.map(function (m) {
            return (m.keeper ? "🧤 " : "• ") + m.name + (m.rotating ? " " + oController.getText("teams.shareRotating") : "");
          });
          return ["*" + t.name + "* (" + t.members.length + ")"].concat(aLines).join("\n");
        });
        return ["⚽ *" + oController.getText("teams.today") + ": " + (oGame.title || "") + "*\n" + sWhen].concat(aBlocks).join("\n\n");
      },

      share: function (oController, oGame, aTeams) {
        window.open("https://wa.me/?text=" + encodeURIComponent(this.shareText(oController, oGame, aTeams)), "_blank", "noopener");
      }
    };
  }
);
