// Assistente Novo evento (issue #25; seção 7.0.1): tipo → dados → cobrança →
// regras → revisar. Os padrões vêm do servidor (function eventDefaults), que é
// quem também os aplica ao gravar; o evento nasce num POST só (faixas e, na
// seleção manual, os chamados), a capa sobe em seguida e, se for o caso, o
// evento é publicado.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "sap/ui/core/format/DateFormat",
    "sap/ui/core/format/NumberFormat",
    "futebol/common/model/fileUpload"
  ],
  function (BaseController, JSONModel, MessageBox, MessageToast, DateFormat, NumberFormat, fileUpload) {
    "use strict";

    var MS_PER_DAY = 24 * 60 * 60 * 1000;
    var DAY = DateFormat.getDateInstance({ pattern: "EEEE, dd/MM/yyyy" });
    var SHORT_DAY = DateFormat.getDateInstance({ pattern: "dd/MM" });
    var DEADLINE = DateFormat.getDateTimeInstance({ pattern: "dd/MM HH:mm" });
    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    // ---- conversões entre o JSON do assistente e os tipos do OData V2 ----

    function pad(n) {
      return String(n).padStart(2, "0");
    }
    /** Edm.Time ({ ms }) → "HH:mm:ss" */
    function timeOf(oTime) {
      if (!oTime) {
        return "";
      }
      var iMinutes = Math.floor(oTime.ms / 60000);
      return pad(Math.floor(iMinutes / 60)) + ":" + pad(iMinutes % 60) + ":00";
    }
    /** "HH:mm:ss" → Edm.Time */
    function edmTime(sTime) {
      if (!sTime) {
        return null;
      }
      var a = sTime.split(":").map(Number);
      return { __edmType: "Edm.Time", ms: ((a[0] * 60 + a[1]) * 60 + (a[2] || 0)) * 1000 };
    }
    /** Edm.DateTime de data pura (meia-noite UTC) → "yyyy-MM-dd" */
    function dayOf(oDate) {
      return oDate ? oDate.toISOString().slice(0, 10) : "";
    }
    /** "yyyy-MM-dd" → meia-noite UTC */
    function edmDate(sDay) {
      return sDay ? new Date(sDay + "T00:00:00Z") : null;
    }
    /** Instante → "yyyy-MM-ddTHH:mm:ss" no horário do navegador (o do DateTimePicker) */
    function localStamp(oDate) {
      if (!oDate) {
        return "";
      }
      return (
        oDate.getFullYear() + "-" + pad(oDate.getMonth() + 1) + "-" + pad(oDate.getDate()) +
        "T" + pad(oDate.getHours()) + ":" + pad(oDate.getMinutes()) + ":00"
      );
    }

    function blank() {
      return {
        types: [],
        pixKeys: [],
        players: [],
        games: [],
        eventType_ID: null,
        category: null,
        typeName: "",
        icon: "",
        color: "",
        title: "",
        eventDate: "",
        startTime: "",
        endTime: "",
        location: "",
        description: "",
        linkedGame_ID: "",
        chargeMode: "PER_PERSON",
        paymentTiming: "AFTER",
        prices: [],
        totalCost: null,
        pixKey_ID: "",
        paymentDeadline: "",
        outfieldSlots: 0,
        goalkeeperSlots: 0,
        limitSlots: false,
        slots: null,
        confirmationDeadline: "",
        allowGuests: true,
        maxGuests: 1,
        audience: "ALL",
        selectedPlayers: [],
        coverName: "",
        chargeValid: true,
        rulesValid: true,
        onReview: false,
        summary: {}
      };
    }

    return BaseController.extend("futebol.admin.controller.NewEvent", {
      onInit: function () {
        this._oModel = new JSONModel(blank());
        this.setModel(this._oModel, "newEvent");
        // O resumo acompanha o que o admin mudar depois de chegar ao último passo.
        this._oModel.attachPropertyChange(
          function () {
            this._validate();
            if (this._oModel.getProperty("/onReview")) {
              this._summarize();
            }
          }.bind(this)
        );
        this.getRouter().getRoute("newEvent").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function () {
        var oWizard = this.byId("wizard");
        oWizard.discardProgress(this.byId("stepType"));
        this.byId("typeCards").removeSelections(true);
        this.byId("wizCover").clear();
        this._oCover = null;
        this._oModel.setData(blank());
        var oView = this.getView();
        oView.setBusy(true);
        var sToday = dayOf(new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())));
        Promise.all([
          this._read("/EventTypes", { $filter: "active eq true", $orderby: "category,name" }),
          this._read("/PixKeys", { $filter: "active eq true", $select: "ID,description", $orderby: "description" }),
          this._read("/Players", { $filter: "status eq 'ACTIVE'", $select: "ID,fullName,nickname", $orderby: "fullName" }),
          this._read("/Events", {
            $filter: "eventCategory eq 'MATCH' and (status eq 'DRAFT' or status eq 'OPEN') and eventDate ge datetime'" + sToday + "T00:00:00'",
            $select: "ID,title,eventDate",
            $orderby: "eventDate"
          }),
          this._read("/Settings(1)", { $select: "defaultWeekday" })
        ]).then(
          function (a) {
            oView.setBusy(false);
            this._oModel.setProperty("/types", a[0].results);
            this._oModel.setProperty("/pixKeys", a[1].results);
            this._oModel.setProperty(
              "/players",
              a[2].results.map(function (p) {
                return { ID: p.ID, label: p.nickname ? p.fullName + " (" + p.nickname + ")" : p.fullName };
              })
            );
            this._oModel.setProperty(
              "/games",
              [{ ID: "", label: this.getText("wizard.noLink") }].concat(
                a[3].results.map(function (g) {
                  return { ID: g.ID, day: dayOf(g.eventDate), label: SHORT_DAY.format(g.eventDate, true) + " · " + g.title };
                })
              )
            );
            this._iWeekday = a[4].defaultWeekday;
          }.bind(this),
          function (oError) {
            oView.setBusy(false);
            this.showError(oError);
          }.bind(this)
        );
      },

      // ---------------------------------------------------------------- 1. tipo

      onTypeSelected: function (oEvent) {
        var oType = oEvent.getParameter("listItem").getBindingContext("newEvent").getObject();
        var oWizard = this.byId("wizard");
        // Trocou de tipo depois de avançar: os passos seguintes recomeçam com os padrões do novo.
        if (oWizard.getProgress() > 1) {
          oWizard.discardProgress(this.byId("stepType"), true);
        }
        var m = this._oModel;
        m.setProperty("/eventType_ID", oType.ID);
        m.setProperty("/category", oType.category);
        m.setProperty("/typeName", oType.name);
        m.setProperty("/icon", oType.icon || "sap-icon://appointment");
        m.setProperty("/color", oType.color || "Default");
        m.setProperty("/eventDate", m.getProperty("/eventDate") || this._nextWeekday());
        m.setProperty("/startTime", "");
        m.setProperty("/linkedGame_ID", "");
        m.setProperty("/paymentTiming", ""); // vem do tipo
        this._deadlineTouched = false;
        this._payTouched = false;

        var oView = this.getView();
        oView.setBusy(true);
        var oModel = this.getModel();
        Promise.all([
          this._defaults(),
          this._read(oModel.createKey("/EventTypes", { ID: oType.ID }) + "/defaultPrices", { $orderby: "sortOrder" })
        ]).then(
          function (a) {
            oView.setBusy(false);
            var d = a[0];
            m.setProperty("/title", d.title);
            m.setProperty("/startTime", timeOf(d.startTime));
            m.setProperty("/endTime", timeOf(d.endTime));
            m.setProperty("/location", d.location || "");
            m.setProperty("/chargeMode", d.chargeMode || "PER_PERSON");
            m.setProperty("/paymentTiming", d.paymentTiming || "AFTER");
            m.setProperty("/pixKey_ID", d.pixKey_ID || "");
            m.setProperty("/outfieldSlots", d.outfieldSlots || 0);
            m.setProperty("/goalkeeperSlots", d.goalkeeperSlots || 0);
            m.setProperty("/limitSlots", !!d.limitSlots);
            m.setProperty("/slots", d.slots || null);
            m.setProperty("/allowGuests", !!d.allowGuests);
            m.setProperty("/maxGuests", d.maxGuests || 1);
            this._applyDeadlines(d);
            m.setProperty(
              "/prices",
              a[1].results.map(function (p) {
                return { description: p.description, amount: Number(p.amount), forGuest: !!p.forGuest };
              })
            );
            this._suggestGame();
            this._validate();
          }.bind(this),
          function (oError) {
            oView.setBusy(false);
            this.showError(oError);
          }.bind(this)
        );
      },

      /** Padrões do tipo na data (e na hora, se já escolhida), calculados no servidor. */
      _defaults: function () {
        var m = this._oModel;
        var oParams = { eventTypeId: m.getProperty("/eventType_ID"), eventDate: edmDate(m.getProperty("/eventDate")) };
        if (m.getProperty("/startTime")) {
          oParams.startTime = edmTime(m.getProperty("/startTime"));
        }
        if (m.getProperty("/paymentTiming")) {
          oParams.paymentTiming = m.getProperty("/paymentTiming");
        }
        var oModel = this.getModel();
        return new Promise(function (resolve, reject) {
          oModel.callFunction("/eventDefaults", {
            method: "GET",
            groupId: "actions",
            urlParameters: oParams,
            success: function (oData) {
              resolve(oData.eventDefaults || oData);
            },
            error: reject
          });
        });
      },

      /** Prazos que o admin não mexeu acompanham a data e a hora. */
      _applyDeadlines: function (d) {
        if (!this._deadlineTouched) {
          this._oModel.setProperty("/confirmationDeadline", localStamp(d.confirmationDeadline));
        }
        if (!this._payTouched) {
          this._oModel.setProperty("/paymentDeadline", dayOf(d.paymentDeadline));
        }
      },

      // ---------------------------------------------------------------- 2. dados

      onDateChange: function () {
        var m = this._oModel;
        var sStart = m.getProperty("/startTime");
        var sEnd = m.getProperty("/endTime");
        // Fim antes do início: empurra o fim para uma hora depois (até 23:59).
        if (sStart && (!sEnd || sEnd <= sStart)) {
          var iEnd = Math.min(edmTime(sStart).ms + 3600000, 86340000);
          m.setProperty("/endTime", timeOf({ ms: iEnd }));
        }
        this._suggestGame();
        if (!m.getProperty("/eventType_ID") || !m.getProperty("/eventDate")) {
          return;
        }
        this._defaults().then(this._applyDeadlines.bind(this), this.showError.bind(this));
      },

      onDeadlineTouched: function () {
        this._deadlineTouched = true;
      },

      onPayTouched: function () {
        this._payTouched = true;
      },

      /** Evento social no dia de um jogo: sugere o vínculo (o admin pode tirar). */
      _suggestGame: function () {
        var m = this._oModel;
        if (m.getProperty("/category") !== "SOCIAL" || m.getProperty("/linkedGame_ID")) {
          return;
        }
        var sDay = m.getProperty("/eventDate");
        var oGame = m.getProperty("/games").find(function (g) {
          return g.ID && g.day === sDay;
        });
        if (oGame) {
          m.setProperty("/linkedGame_ID", oGame.ID);
        }
      },

      onCoverChange: function (oEvent) {
        var oFile = oEvent.getParameter("files") && oEvent.getParameter("files")[0];
        this._oCover = oFile || null;
        this._oModel.setProperty("/coverName", oFile ? oFile.name : "");
      },

      onWrongType: function () {
        MessageBox.error(this.getText("wizard.coverWrongType"));
      },

      // ---------------------------------------------------------------- 3. cobrança

      onChargeChange: function () {
        this._validate();
      },

      /** Pagar antes ou depois (#39): o prazo que o admin não mexeu acompanha. */
      onTimingChange: function () {
        this._validate();
        if (this._oModel.getProperty("/eventDate")) {
          this._defaults().then(this._applyDeadlines.bind(this), this.showError.bind(this));
        }
      },

      timingHint: function (sMode, sTiming) {
        return this.getText("wizard.hint." + (sMode === "SPLIT" ? "split" : "person") + (sTiming === "BEFORE" ? "Before" : "After"));
      },

      onAddPrice: function () {
        var aPrices = this._oModel.getProperty("/prices").concat([{ description: "", amount: 0, forGuest: false }]);
        this._oModel.setProperty("/prices", aPrices);
        this._validate();
      },

      onRemovePrice: function (oEvent) {
        var iIndex = Number(oEvent.getSource().getBindingContext("newEvent").getPath().split("/").pop());
        var aPrices = this._oModel.getProperty("/prices").slice();
        aPrices.splice(iIndex, 1);
        this._oModel.setProperty("/prices", aPrices);
        this._validate();
      },

      onValidateCharge: function () {
        this._validate();
      },

      onValidateRules: function () {
        this._validate();
      },

      _validate: function () {
        var m = this._oModel;
        var sMode = m.getProperty("/chargeMode");
        var aPrices = m.getProperty("/prices");
        var bCharge =
          sMode === "FREE" ||
          (sMode === "SPLIT" && (m.getProperty("/paymentTiming") === "AFTER" || Number(m.getProperty("/totalCost")) > 0)) ||
          (sMode === "PER_PERSON" &&
            aPrices.length > 0 &&
            aPrices.every(function (p) {
              return (p.description || "").trim() && Number(p.amount) >= 0;
            }));
        m.setProperty("/chargeValid", bCharge);
        m.setProperty("/rulesValid", m.getProperty("/audience") !== "SELECTED" || m.getProperty("/selectedPlayers").length > 0);
      },

      // ---------------------------------------------------------------- 5. revisar

      onStepActivate: function (oEvent) {
        var bReview = oEvent.getParameter("index") === this.byId("wizard").getSteps().length;
        if (bReview) {
          this._summarize();
        }
        this._oModel.setProperty("/onReview", bReview);
      },

      _summarize: function () {
        var m = this._oModel;
        var d = m.getData();
        var sMode = d.chargeMode;
        var oFirst = d.prices.find(function (p) {
          return !p.forGuest;
        });
        var oGame = d.games.find(function (g) {
          return g.ID && g.ID === d.linkedGame_ID;
        });
        var sSlots =
          d.category === "MATCH"
            ? this.getText("wizard.slotsMatch", [d.outfieldSlots, d.goalkeeperSlots])
            : d.limitSlots && d.slots
              ? String(d.slots)
              : this.getText("wizard.noLimit");
        var oAudience = { ALL: "wizard.audienceAll", MONTHLY: "wizard.audienceMonthly" };
        m.setProperty("/summary", {
          when:
            (d.eventDate ? DAY.format(edmDate(d.eventDate), true) : "—") +
            (d.startTime ? " · " + d.startTime.slice(0, 5) + (d.endTime ? "–" + d.endTime.slice(0, 5) : "") : ""),
          linkedGame: oGame ? oGame.label : "",
          charge:
            sMode === "PER_PERSON"
              ? d.prices
                  .map(function (p) {
                    return p.description + ": R$ " + MONEY.format(Number(p.amount) || 0);
                  })
                  .join(" · ")
              : sMode === "SPLIT"
                ? d.paymentTiming === "AFTER"
                  ? this.getText("wizard.splitLaterSummary")
                  : this.getText("wizard.splitSummary", [MONEY.format(Number(d.totalCost) || 0)])
                : this.getText("wizard.free"),
          price: sMode === "PER_PERSON" && oFirst ? MONEY.format(Number(oFirst.amount) || 0) : "",
          priceUnit: sMode === "PER_PERSON" && oFirst ? "R$" : "",
          slots: sSlots,
          deadline: d.confirmationDeadline ? DEADLINE.format(new Date(d.confirmationDeadline)) : "—",
          audience:
            d.audience === "SELECTED"
              ? this.getText("wizard.audienceCount", [d.selectedPlayers.length])
              : this.getText(oAudience[d.audience]),
          cover: d.coverName || this.getText("wizard.noCover")
        });
      },

      onSaveDraft: function () {
        this._save(false);
      },

      onPublish: function () {
        this._save(true);
      },

      _payload: function () {
        var d = this._oModel.getData();
        var bSocial = d.category === "SOCIAL";
        var oPayload = {
          eventType_ID: d.eventType_ID,
          title: d.title.trim(),
          description: d.description.trim() || null,
          eventDate: edmDate(d.eventDate),
          startTime: edmTime(d.startTime),
          endTime: edmTime(d.endTime),
          location: d.location.trim() || null,
          chargeMode: d.chargeMode,
          paymentTiming: bSocial && d.chargeMode !== "FREE" ? d.paymentTiming : null,
          totalCost: d.chargeMode === "SPLIT" && Number(d.totalCost) > 0 ? Number(d.totalCost).toFixed(2) : null,
          pixKey_ID: d.chargeMode !== "FREE" && d.pixKey_ID ? d.pixKey_ID : null,
          paymentDeadline: d.chargeMode !== "FREE" ? edmDate(d.paymentDeadline) : null,
          confirmationDeadline: d.confirmationDeadline ? new Date(d.confirmationDeadline) : null,
          maxGuests: d.allowGuests ? Number(d.maxGuests) || 1 : 0,
          audience: d.audience,
          linkedGame_ID: bSocial && d.linkedGame_ID ? d.linkedGame_ID : null,
          prices:
            d.chargeMode === "PER_PERSON"
              ? d.prices.map(function (p, i) {
                  return {
                    description: p.description.trim(),
                    amount: (Number(p.amount) || 0).toFixed(2),
                    forGuest: !!p.forGuest,
                    sortOrder: i + 1
                  };
                })
              : []
        };
        if (bSocial) {
          oPayload.slots = d.limitSlots && d.slots ? Number(d.slots) : null;
        } else {
          oPayload.outfieldSlots = Number(d.outfieldSlots) || 0;
          oPayload.goalkeeperSlots = Number(d.goalkeeperSlots) || 0;
        }
        if (d.audience === "SELECTED") {
          oPayload.attendances = d.selectedPlayers.map(function (sId) {
            return { player_ID: sId };
          });
        }
        return oPayload;
      },

      /** Cria o evento, sobe a capa e, se pedido, publica. Depois abre o detalhe. */
      _save: function (bPublish) {
        var oView = this.getView();
        oView.setBusy(true);
        this._create(this._payload())
          .then(
            function (sId) {
              return this._uploadCover(sId)
                .then(
                  function () {
                    oView.setBusy(false);
                    if (!bPublish) {
                      MessageToast.show(this.getText("wizard.saved"));
                      return;
                    }
                    return this.callAction("Events_publish", { ID: sId }).then(
                      function (iInvited) {
                        MessageToast.show(this.getText("event.published", [iInvited]));
                      }.bind(this),
                      function () {} // o erro já apareceu; o evento fica como rascunho
                    );
                  }.bind(this)
                )
                .then(
                  function () {
                    this.navTo("eventDetail", { eventId: sId }, true);
                  }.bind(this)
                );
            }.bind(this),
            function (oError) {
              oView.setBusy(false);
              this.showError(oError);
            }.bind(this)
          );
      },

      _create: function (oPayload) {
        var oModel = this.getModel();
        return new Promise(function (resolve, reject) {
          oModel.create("/Events", oPayload, {
            groupId: "actions",
            success: function (oData) {
              resolve(oData.ID);
            },
            error: reject
          });
        });
      },

      /** A capa não impede o evento: se falhar, avisa e segue (dá para enviar no detalhe). */
      _uploadCover: function (sId) {
        if (!this._oCover) {
          return Promise.resolve();
        }
        return fileUpload
          .prepare(this._oCover)
          .then(function (oBlob) {
            return fileUpload.put("/events/" + encodeURIComponent(sId) + "/cover", oBlob);
          })
          .catch(
            function (oError) {
              var sMessage = oError.i18nKey ? this.getText(oError.i18nKey) : oError.message;
              return new Promise(function (resolve) {
                MessageBox.warning(this.getText("wizard.coverFailed", [sMessage]), { onClose: resolve });
              }.bind(this));
            }.bind(this)
          );
      },

      onCancel: function () {
        this.navTo("events");
      },

      // ---------------------------------------------------------------- apoio

      /** Próxima data (hoje inclusive) no dia da semana padrão: 1 = segunda ... 7 = domingo. */
      _nextWeekday: function () {
        var oToday = new Date();
        var iToday = oToday.getDay() || 7;
        var iAhead = ((this._iWeekday || 2) - iToday + 7) % 7;
        return dayOf(new Date(Date.UTC(oToday.getFullYear(), oToday.getMonth(), oToday.getDate()) + iAhead * MS_PER_DAY));
      },

      _read: function (sPath, oUrlParameters) {
        var oModel = this.getModel();
        return new Promise(function (resolve, reject) {
          oModel.read(sPath, { groupId: "actions", urlParameters: oUrlParameters, success: resolve, error: reject });
        });
      }
    });
  }
);
