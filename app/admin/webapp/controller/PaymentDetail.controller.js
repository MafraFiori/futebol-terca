// Detalhe do pagamento (issue #20): comprovante com zoom, dados e as ações
// Aprovar / Rejeitar / Cancelar (as mesmas da lista, em ./paymentActions).
// A rota é pagamentos/{chargeId}: o link do aviso "Pagamento para conferir".
sap.ui.define(
  ["futebol/common/controller/BaseController", "sap/ui/core/format/NumberFormat", "./paymentActions"],
  function (BaseController, NumberFormat, paymentActions) {
    "use strict";

    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    return BaseController.extend("futebol.admin.controller.PaymentDetail", {
      onInit: function () {
        paymentActions.init(this);
        this.getRouter().getRoute("paymentDetail").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function (oEvent) {
        var sId = oEvent.getParameter("arguments").chargeId;
        var oModel = this.getModel();
        oModel.metadataLoaded().then(
          function () {
            this.getView().bindElement({
              path: oModel.createKey("/Charges", { ID: sId }),
              events: {
                dataRequested: this._setBusy.bind(this, true),
                dataReceived: function (oEvt) {
                  this._setBusy(false);
                  if (!oEvt.getParameter("data")) {
                    this.getRouter().getTargets().display("notFound");
                  }
                }.bind(this)
              }
            });
            this.getView().getElementBinding().refresh(true);
          }.bind(this)
        );
      },

      onGoPayments: function () {
        this.navTo("payments");
      },

      onZoom: function () {
        this.byId("lightBox").open();
      },

      onApprove: function () {
        paymentActions.approve(this, [this._row()]).then(this._refresh.bind(this));
      },

      onReject: function () {
        paymentActions.reject(this, [this._row()]).then(this._refresh.bind(this));
      },

      onCancel: function () {
        paymentActions.cancel(this, [this._row()]).then(this._refresh.bind(this));
      },

      onReasonChange: function () {
        paymentActions.onReasonChange(this);
      },
      onReasonConfirm: function () {
        paymentActions.onReasonConfirm(this);
      },
      onReasonCancel: function (oPromise) {
        paymentActions.onReasonCancel(this, oPromise);
      },
      onReasonClosed: function () {
        paymentActions.onReasonClosed(this);
      },

      /** Endereço do comprovante; vazio sem comprovante (a imagem nem pede: seria 404). */
      receiptUrl: function (sId, bHasReceipt) {
        return sId && bHasReceipt ? "/charges/" + encodeURIComponent(sId) + "/receipt" : "";
      },

      moneyText: function (vAmount) {
        return vAmount === null || vAmount === undefined ? "" : "R$ " + MONEY.format(Number(vAmount) || 0);
      },

      formatMessage: function (sPattern, sValue) {
        return sPattern ? sPattern.replace("{0}", sValue || "") : "";
      },

      _refresh: function () {
        this.getView().getElementBinding().refresh(true);
      },

      _row: function () {
        var oContext = this.getView().getBindingContext();
        return oContext && oContext.getObject();
      },

      _setBusy: function (bBusy) {
        this.byId("page").setBusy(bBusy);
      }
    });
  }
);
