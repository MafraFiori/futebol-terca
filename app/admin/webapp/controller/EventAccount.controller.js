// Prestação de contas do evento (issue #28): os totais vêm do servidor como
// campos calculados de /Events (srv/lib/accountability.js), inclusive o texto
// para o grupo. Nova despesa usa o mesmo diálogo do Caixa (newExpense.js),
// com o evento já preenchido.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter",
    "sap/ui/core/format/NumberFormat",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "./newExpense",
    "./splitCosts"
  ],
  function (BaseController, Filter, FilterOperator, Sorter, NumberFormat, MessageToast, MessageBox, newExpense, splitCosts) {
    "use strict";

    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    return BaseController.extend("futebol.admin.controller.EventAccount", {
      onInit: function () {
        this.getRouter().getRoute("eventAccount").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function (oEvent) {
        this._sEventId = oEvent.getParameter("arguments").eventId;
        var oModel = this.getModel();
        oModel.metadataLoaded().then(
          function () {
            this.getView().bindElement({
              path: oModel.createKey("/Events", { ID: this._sEventId }),
              events: {
                dataReceived: function (oData) {
                  if (!oData.getParameter("data")) {
                    this.getRouter().getTargets().display("notFound");
                  }
                }.bind(this)
              }
            });
            this._refresh();
          }.bind(this)
        );
      },

      money: function (vAmount) {
        return vAmount === null || vAmount === undefined ? "" : "R$ " + MONEY.format(Number(vAmount));
      },

      onGoEvents: function () {
        this.navTo("events");
      },

      onGoEvent: function () {
        this.navTo("eventDetail", { eventId: this._sEventId });
      },

      onBeforeRebindExpenses: function (oEvent) {
        var oParams = oEvent.getParameter("bindingParams");
        oParams.filters.push(new Filter("event_ID", FilterOperator.EQ, this._sEventId));
        if (!oParams.sorter.length) {
          oParams.sorter.push(new Sorter("expenseDate"));
        }
      },

      onBeforeRebindCharges: function (oEvent) {
        var oParams = oEvent.getParameter("bindingParams");
        oParams.filters.push(new Filter("event_ID", FilterOperator.EQ, this._sEventId));
        oParams.filters.push(new Filter("status", FilterOperator.NE, "CANCELLED"));
      },

      /** Recarrega os totais e as duas tabelas. */
      _refresh: function () {
        var oBinding = this.getView().getElementBinding();
        if (oBinding) {
          oBinding.refresh(true);
        }
        ["stAccountExpenses", "stAccountCharges"].forEach(
          function (sId) {
            var oTable = this.byId(sId);
            if (oTable.isInitialised()) {
              oTable.rebindTable();
            } else {
              oTable.attachEventOnce("initialise", function () {
                oTable.rebindTable();
              });
            }
          }.bind(this)
        );
      },

      _text: function () {
        var oContext = this.getView().getBindingContext();
        return (oContext && oContext.getProperty("accountText")) || "";
      },

      // ---------------------------------------------------------------- compartilhar

      onCopy: function () {
        var sText = this._text();
        var fnDone = function () {
          MessageToast.show(this.getText("copied"));
        }.bind(this);
        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(sText).then(fnDone, this._showText.bind(this, sText));
        } else {
          this._showText(sText);
        }
      },

      /** Sem acesso à área de transferência (http): mostra o texto para copiar à mão. */
      _showText: function (sText) {
        MessageBox.information(sText, { title: this.getText("account.copy") });
      },

      onShare: function () {
        window.open("https://wa.me/?text=" + encodeURIComponent(this._text()), "_blank", "noopener");
      },

      // ---------- Ratear custo (#39; splitCosts.js) ----------

      onSplitCosts: function () {
        splitCosts.open(this, this._refresh.bind(this));
      },

      onSplitSave: function () {
        splitCosts.save(this);
      },

      onSplitCancel: function () {
        splitCosts.close(this);
      },

      // ---------------------------------------------------------------- nova despesa (newExpense.js)

      onNewExpense: function () {
        newExpense.open(this, {
          eventId: this._sEventId,
          eventTitle: this.getView().getBindingContext().getProperty("title"),
          category: "BARBECUE",
          onSaved: this._afterExpense.bind(this)
        });
      },

      _afterExpense: function () {
        MessageToast.show(this.getText("account.expenseSaved"));
        this._refresh();
      },

      onNewFileChosen: function (oEvent) {
        newExpense.fileChosen(this, oEvent);
      },

      onWrongType: function () {
        MessageBox.error(this.getText("upload.wrongType"));
      },

      onSaveNew: function () {
        newExpense.save(this);
      },

      onCancelNew: function (oPromise) {
        newExpense.cancel(this, oPromise);
      },

      onNewDialogClosed: function () {
        newExpense.closed(this);
      }
    });
  }
);
