// Vou / Não vou (issue #15), usado pela agenda e pelo detalhe do evento.
// As regras estão no servidor (srv/lib/attendance.js); aqui só chamar a action,
// confirmar a desistência e contar o resultado ao jogador. Avulso que confirma
// um jogo recebe a diária (#18): o app mostra o valor e oferece pagar na hora.
// Jogo com churrasco vinculado (#25): logo depois de confirmar, o diálogo
// "Bora pro churrasco? 🍖" oferece confirmar o churrasco também.
// Evento social por pessoa (#26): com mais de uma faixa para o jogador, ele
// escolhe a dele antes; a cobrança nasce na hora e o app vai direto pagar.
sap.ui.define(
  [
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "sap/ui/core/format/NumberFormat",
    "sap/m/Dialog",
    "sap/m/Button",
    "sap/m/VBox",
    "sap/m/Title",
    "sap/m/Text",
    "sap/m/ObjectNumber",
    "sap/ui/core/Icon",
    "sap/m/List",
    "sap/m/StandardListItem",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter"
  ],
  function (MessageBox, MessageToast, NumberFormat, Dialog, Button, VBox, Title, Text, ObjectNumber, Icon, List, StandardListItem, Filter, FilterOperator, Sorter) {
    "use strict";

    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    /** "Presença confirmada. A diária deste jogo é R$ 25,00." → Pagar agora / Depois. */
    function offerPayment(oController, oResult) {
      var sPay = oController.getText("presence.payNow");
      MessageBox.confirm(oController.getText("presence.dropInFee", [MONEY.format(Number(oResult.chargeAmount) || 0)]), {
        title: oController.getText("presence.confirmedTitle"),
        actions: [sPay, oController.getText("presence.payLater")],
        emphasizedAction: sPay,
        onClose: function (sChosen) {
          if (sChosen === sPay) {
            oController.navTo("chargeDetail", { chargeId: oResult.chargeId });
          }
        }
      });
    }

    /**
     * "Bora pro churrasco? 🍖": valor por pessoa em destaque e quantos já vão.
     * Resolve quando o diálogo fecha (respondendo ou não), para a diária vir depois.
     */
    function offerLinked(oController, oResult) {
      return new Promise(function (resolve) {
        var bYes = false;
        var oContent = new VBox({
          alignItems: "Center",
          items: [
            new Icon({ src: "sap-icon://meal", size: "3rem", color: "#C0399F" }),
            new Title({ text: oResult.linkedTitle, level: "H3", wrapping: true, textAlign: "Center" }).addStyleClass("sapUiSmallMarginTop"),
            new ObjectNumber({
              number: "R$ " + MONEY.format(Number(oResult.linkedAmount) || 0),
              unit: oController.getText("linked.perPerson"),
              emphasized: true,
              visible: oResult.linkedAmount !== null && oResult.linkedAmount !== undefined
            }).addStyleClass("sapMObjectNumberLarge sapUiSmallMarginTop"),
            new Text({
              text: oController.getText(oResult.linkedConfirmed === 1 ? "linked.oneGoing" : "linked.going", [oResult.linkedConfirmed || 0]),
              textAlign: "Center"
            }).addStyleClass("sapUiTinyMarginTop")
          ]
        }).addStyleClass("sapUiMediumMargin");
        var oDialog = new Dialog({
          title: oController.getText("linked.title"),
          contentWidth: "20rem",
          content: [oContent],
          beginButton: new Button({
            text: oController.getText("linked.yes"),
            type: "Emphasized",
            press: function () {
              bYes = true;
              oDialog.close();
            }
          }),
          endButton: new Button({
            text: oController.getText("linked.notNow"),
            press: function () {
              oDialog.close();
            }
          }),
          afterClose: function () {
            oDialog.destroy();
            if (!bYes) {
              resolve();
              return;
            }
            run(oController, "MyEvents_confirm", { ID: oResult.linkedAttendanceId }).then(function (oLinked) {
              // Por pessoa com cobrança (#26): direto para o pagamento.
              if (oLinked.chargeId) {
                oController.navTo("chargeDetail", { chargeId: oLinked.chargeId });
              } else {
                MessageToast.show(
                  oLinked.status === "WAITLIST"
                    ? oController.getText("presence.waitlisted", [oLinked.waitlistPosition])
                    : oController.getText("linked.confirmed", [oResult.linkedTitle])
                );
              }
              resolve();
            });
          }
        });
        oController.getView().addDependent(oDialog);
        oDialog.open();
      });
    }

    /** Nunca rejeita: em erro, o callAction já mostrou a mensagem e a promise fica pendente. */
    function run(oController, sAction, oRow, oExtra) {
      return oController.callAction(sAction, Object.assign({ ID: oRow.ID }, oExtra)).then(
        function (oResult) {
          oController.getModel().refresh(true);
          return oResult;
        },
        function () {
          return new Promise(function () {});
        }
      );
    }

    /**
     * Faixa do jogador num evento social por pessoa. Com uma faixa só (o comum:
     * "Jogador do grupo"), o servidor já usa essa: resolve null sem perguntar.
     * Fechar o diálogo sem escolher deixa a promise pendente (nada acontece).
     */
    function chooseTier(oController, oRow) {
      if (oRow.eventCategory !== "SOCIAL" || oRow.chargeMode !== "PER_PERSON") {
        return Promise.resolve(null);
      }
      return new Promise(function (resolve) {
        oController.getModel().read("/EventPrices", {
          groupId: "actions",
          filters: [new Filter("event_ID", FilterOperator.EQ, oRow.eventId), new Filter("forGuest", FilterOperator.EQ, false)],
          sorters: [new Sorter("sortOrder")],
          success: function (oData) {
            var aTiers = oData.results;
            if (aTiers.length <= 1) {
              resolve(null);
              return;
            }
            var oDialog = new Dialog({
              title: oController.getText("tier.title"),
              contentWidth: "20rem",
              content: [
                new List({
                  mode: "SingleSelectMaster",
                  items: aTiers.map(function (t) {
                    var fAmount = Number(t.amount) || 0;
                    return new StandardListItem({
                      title: t.description,
                      info: fAmount ? "R$ " + MONEY.format(fAmount) : oController.getText("tier.free")
                    }).data("id", t.ID);
                  }),
                  selectionChange: function (oEvent) {
                    var sId = oEvent.getParameter("listItem").data("id");
                    oDialog.close();
                    resolve(sId);
                  }
                })
              ],
              endButton: new Button({
                text: oController.getText("linked.notNow"),
                press: function () {
                  oDialog.close();
                }
              }),
              afterClose: function () {
                oDialog.destroy();
              }
            });
            oController.getView().addDependent(oDialog);
            oDialog.open();
          },
          error: function () {
            resolve(null); // sem as faixas, o servidor usa a de jogador
          }
        });
      });
    }

    return {
      /** Data de hoje (meia-noite UTC), para filtrar Edm.DateTime de data pura. */
      today: function () {
        var oNow = new Date();
        return new Date(Date.UTC(oNow.getFullYear(), oNow.getMonth(), oNow.getDate()));
      },

      /** O texto que explica a situação da linha: por que não dá, ou o que vai acontecer. */
      hint: function (oRow) {
        if (!oRow.canConfirm && oRow.confirmHint && oRow.status !== "CONFIRMED") {
          return oRow.confirmHint;
        }
        if (oRow.confirmGoesToWaitlist) {
          return oRow.confirmHint;
        }
        if (!oRow.canDecline && oRow.declineHint && oRow.status !== "DECLINED") {
          return oRow.declineHint;
        }
        // Pode desistir, mas com consequência (#35): conta como falta.
        if (oRow.status === "CONFIRMED" && oRow.declineHint) {
          return oRow.declineHint;
        }
        return "";
      },

      /** Jogo: "Linha 10/14 · Goleiros 1/2". Outros: "3 vagas restantes" ou "8 confirmados". */
      spotsText: function (oController, sCategory, iConfirmed, iTotal, iLeft, iOutfield, iOutfieldSlots, iKeepers, iKeeperSlots) {
        if (!sCategory) {
          return "";
        }
        if (sCategory === "MATCH") {
          return oController.getText("event.spotsByPosition", [iOutfield || 0, iOutfieldSlots || 0, iKeepers || 0, iKeeperSlots || 0]);
        }
        if (iTotal === null || iTotal === undefined) {
          return oController.getText("event.confirmedNoLimit", [iConfirmed || 0]);
        }
        if (!iLeft) {
          return oController.getText("event.full");
        }
        return oController.getText(iLeft === 1 ? "event.spotLeft" : "event.spotsLeft", [iLeft]);
      },

      confirm: function (oController, oRow) {
        return chooseTier(oController, oRow).then(function (sTierId) {
          return run(oController, "MyEvents_confirm", oRow, sTierId ? { priceTierId: sTierId } : null).then(function (oResult) {
            var pLinked = oResult.linkedAttendanceId ? offerLinked(oController, oResult) : Promise.resolve();
            return pLinked.then(function () {
              // Evento social por pessoa: direto para o pagamento (seção 7.0.1).
              if (oResult.chargeId && oRow.eventCategory === "SOCIAL") {
                MessageToast.show(oController.getText("presence.eventCharge", ["R$ " + MONEY.format(Number(oResult.chargeAmount) || 0)]));
                oController.navTo("chargeDetail", { chargeId: oResult.chargeId });
                return;
              }
              if (oResult.chargeId) {
                offerPayment(oController, oResult);
                return;
              }
              if (oResult.status === "CONFIRMED" && oRow.chargeMode === "SPLIT" && oRow.eventCategory === "SOCIAL") {
                MessageToast.show(oController.getText("presence.splitConfirmed"));
                return;
              }
              if (!oResult.linkedAttendanceId) {
                MessageToast.show(
                  oResult.status === "WAITLIST"
                    ? oController.getText("presence.waitlisted", [oResult.waitlistPosition])
                    : oController.getText("presence.confirmed")
                );
              }
            });
          });
        });
      },

      /** Quem estava confirmado confirma a desistência: a vaga vai para a fila. */
      decline: function (oController, oRow) {
        var pAsk = Promise.resolve();
        if (oRow.status === "CONFIRMED") {
          var sAction = oController.getText("presence.withdraw");
          pAsk = new Promise(function (resolve) {
            MessageBox.confirm([oController.getText("presence.confirmWithdraw", [oRow.title]), oRow.declineHint].filter(Boolean).join("\n\n"), {
              title: sAction,
              actions: [sAction, MessageBox.Action.CANCEL],
              emphasizedAction: sAction,
              onClose: function (sChosen) {
                if (sChosen === sAction) {
                  resolve();
                }
              }
            });
          });
        }
        return pAsk
          .then(function () {
            return run(oController, "MyEvents_decline", oRow);
          })
          .then(function () {
            MessageToast.show(oController.getText("presence.declined"));
          });
      }
    };
  }
);
