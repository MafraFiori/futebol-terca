// Meus convidados (issue #27; seção 6.4), usado pelo detalhe do evento. As regras
// (limite, prazo, vaga, faixa, cobrança) estão no servidor (srv/lib/guests.js);
// aqui só montar o diálogo, chamar addGuest / removeGuest e contar o resultado.
//
// "Ambos": o jogo e o evento social vinculado a ele (#25). O app chama addGuest
// no jogo e, com o guestId devolvido, no evento social: o mesmo convidado nos dois.
sap.ui.define(
  [
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "sap/ui/core/format/NumberFormat",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter"
  ],
  function (MessageBox, MessageToast, NumberFormat, JSONModel, Filter, FilterOperator, Sorter) {
    "use strict";

    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });
    var LINKED_FIELDS = "ID,eventId,title,eventTypeName,eventCategory,chargeMode,status,guestsLeft,guestHint";

    function read(oController, sPath, mParams) {
      return new Promise(function (resolve, reject) {
        oController.getModel().read(sPath, Object.assign({ success: resolve, error: reject }, mParams));
      });
    }

    /**
     * O par do evento: o social vinculado a este jogo, ou o jogo a que este
     * social está vinculado. null se não há (ou se o jogador não foi chamado).
     */
    function counterpart(oController, oRow) {
      var oFilter;
      if (oRow.eventCategory === "MATCH") {
        oFilter = new Filter("linkedGameId", FilterOperator.EQ, oRow.eventId);
      } else if (oRow.linkedGameId) {
        oFilter = new Filter("eventId", FilterOperator.EQ, oRow.linkedGameId);
      } else {
        return Promise.resolve(null);
      }
      return read(oController, "/MyEvents", {
        filters: [oFilter],
        sorters: [new Sorter("startTime")],
        urlParameters: { $select: LINKED_FIELDS, $top: 1 }
      }).then(
        function (oData) {
          return oData.results[0] || null;
        },
        function () {
          return null;
        }
      );
    }

    /** Faixas de convidado do evento social por pessoa ("Convidado · R$ 60,00"). */
    function guestTiers(oController, oSocial) {
      if (!oSocial || oSocial.chargeMode !== "PER_PERSON") {
        return Promise.resolve([]);
      }
      return read(oController, "/EventPrices", {
        filters: [new Filter("event_ID", FilterOperator.EQ, oSocial.eventId)],
        sorters: [new Sorter("sortOrder")],
        urlParameters: { $select: "ID,description,amount,forGuest" }
      }).then(function (oData) {
        var aForGuest = oData.results.filter(function (t) {
          return t.forGuest;
        });
        return (aForGuest.length ? aForGuest : oData.results).map(function (t) {
          var nAmount = Number(t.amount) || 0;
          return { ID: t.ID, label: t.description + " · " + (nAmount ? "R$ " + MONEY.format(nAmount) : oController.getText("tier.free")) };
        });
      });
    }

    /** O que entra no diálogo, conforme a escolha Jogo / Social / Ambos. */
    function refreshChoice(oModel) {
      var oData = oModel.getData();
      var aTargets = targets(oData);
      var oSocial = aTargets.filter(function (e) {
        return e.eventCategory !== "MATCH";
      })[0];
      oModel.setProperty(
        "/showPosition",
        aTargets.some(function (e) {
          return e.eventCategory === "MATCH";
        })
      );
      oModel.setProperty("/showTiers", !!oSocial && oData.tiers.length > 1);
    }

    /** Os eventos escolhidos, o jogo primeiro. */
    function targets(oData) {
      if (!oData.hasLinked) {
        return [oData.current];
      }
      if (oData.where === "GAME") {
        return [oData.game];
      }
      if (oData.where === "SOCIAL") {
        return [oData.social];
      }
      return [oData.game, oData.social];
    }

    return {
      /** Abre o diálogo para o evento da página (oRow = linha de MyEvents). */
      open: function (oController, oRow) {
        oController.getView().setBusy(true);
        return counterpart(oController, oRow)
          .then(function (oOther) {
            var bMatch = oRow.eventCategory === "MATCH";
            var oGame = bMatch ? oRow : oOther;
            var oSocial = bMatch ? oOther : oRow;
            return guestTiers(oController, oSocial && oSocial.eventCategory !== "MATCH" ? oSocial : null).then(function (aTiers) {
              var bHasLinked = !!oOther && !!oGame && !!oSocial && oSocial.eventCategory !== "MATCH";
              var bOtherOpen = !!oOther && oOther.guestsLeft > 0;
              var oData = {
                current: oRow,
                game: oGame,
                social: oSocial,
                hasLinked: bHasLinked,
                gameOpen: bMatch || bOtherOpen,
                socialOpen: !bMatch || bOtherOpen,
                socialName: oSocial ? oSocial.eventTypeName || oSocial.title : "",
                // Por que o outro evento não aceita (ex.: "Confirme a sua presença...").
                linkedHint: bHasLinked && !bOtherOpen && oOther.guestHint ? oController.getText("guests.linkedClosed", [oOther.title, oOther.guestHint]) : "",
                where: bMatch ? "GAME" : "SOCIAL",
                name: "",
                nameState: "None",
                phone: "",
                position: "OUTFIELD",
                tiers: aTiers,
                tierId: aTiers.length ? aTiers[0].ID : null,
                rules: oRow.guestRules || ""
              };
              var oModel = new JSONModel(oData);
              refreshChoice(oModel);
              return oModel;
            });
          })
          .then(function (oModel) {
            oController.getView().setBusy(false);
            return oModel;
          })
          .catch(function (oError) {
            oController.getView().setBusy(false);
            oController.showError(oError);
            throw oError;
          });
      },

      refreshChoice: refreshChoice,

      /**
       * Grava: addGuest no(s) evento(s) escolhido(s), um depois do outro (o
       * segundo usa o guestId do primeiro). Resolve com os resultados que deram
       * certo; o erro do servidor já aparece pelo callAction.
       */
      save: function (oController, oData) {
        var aTargets = targets(oData);
        var aDone = [];
        var sGuestId = null;
        return aTargets
          .reduce(function (pPrevious, oEvent) {
            return pPrevious.then(function () {
              var oParams = { eventId: oEvent.eventId };
              if (sGuestId) {
                oParams.guestId = sGuestId;
              } else {
                oParams.name = oData.name.trim();
                if (oData.phone && oData.phone.trim()) {
                  oParams.phone = oData.phone.trim();
                }
                oParams.position = oEvent.eventCategory === "MATCH" ? oData.position : "OUTFIELD";
              }
              if (oEvent.eventCategory !== "MATCH" && oData.tierId) {
                oParams.priceTierId = oData.tierId;
              }
              return oController.callAction("addGuest", oParams).then(function (oResult) {
                sGuestId = oResult.guestId;
                aDone.push({ event: oEvent, result: oResult });
              });
            });
          }, Promise.resolve())
          .then(
            function () {
              return aDone;
            },
            function () {
              return aDone;
            }
          );
      },

      /** Conta o resultado: onde ele entrou e, se houve cobrança, oferece pagar. */
      report: function (oController, sName, aDone) {
        if (!aDone.length) {
          return;
        }
        var aLines = aDone.map(function (d) {
          return d.result.status === "WAITLIST"
            ? oController.getText("guests.waitlistedIn", [sName, d.event.title, d.result.waitlistPosition])
            : oController.getText("guests.confirmedIn", [sName, d.event.title]);
        });
        var aCharges = aDone
          .map(function (d) {
            return d.result;
          })
          .filter(function (r) {
            return !!r.chargeId;
          });
        if (!aCharges.length) {
          MessageToast.show(aLines.join("\n"));
          return;
        }
        var bOne = aCharges.length === 1;
        var sGo = bOne ? oController.getText("presence.payNow") : oController.getText("guests.seeCharges");
        aLines.push(
          bOne
            ? oController.getText("guests.chargeOne", [MONEY.format(Number(aCharges[0].chargeAmount) || 0)])
            : oController.getText("guests.chargeMany", [aCharges.length])
        );
        MessageBox.confirm(aLines.join("\n\n"), {
          title: oController.getText("guests.dialogTitle"),
          actions: [sGo, oController.getText("presence.payLater")],
          emphasizedAction: sGo,
          onClose: function (sChosen) {
            if (sChosen !== sGo) {
              return;
            }
            if (bOne) {
              oController.navTo("chargeDetail", { chargeId: aCharges[0].chargeId });
            } else {
              oController.navTo("charges");
            }
          }
        });
      },

      /** Tirar convidado, com confirmação. Resolve depois de tirar. */
      remove: function (oController, oGuest) {
        return new Promise(function (resolve) {
          var sAction = oController.getText("guests.remove");
          MessageBox.confirm(oController.getText("guests.confirmRemove", [oGuest.name]), {
            title: sAction,
            actions: [sAction, MessageBox.Action.CANCEL],
            emphasizedAction: sAction,
            onClose: function (sChosen) {
              if (sChosen !== sAction) {
                return;
              }
              oController.callAction("MyGuests_removeGuest", { ID: oGuest.ID }).then(
                function () {
                  MessageToast.show(oController.getText("guests.removed", [oGuest.name]));
                  resolve();
                },
                function () {}
              );
            }
          });
        });
      }
    };
  }
);
