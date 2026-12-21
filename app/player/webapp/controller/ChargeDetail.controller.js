// Detalhe da cobrança para o jogador (issue #19): PIX copia e cola com Copiar,
// QR, envio do comprovante (reduzido no navegador) e "Informar pagamento".
// A rota é financeiro/{chargeId}: o link das notificações e do "Pagar agora".
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "sap/m/upload/UploadSetItem",
    "sap/ui/core/format/NumberFormat",
    "futebol/common/model/fileUpload"
  ],
  function (BaseController, JSONModel, MessageToast, MessageBox, UploadSetItem, NumberFormat, fileUpload) {
    "use strict";

    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });
    var EXTENSION = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

    /** Rota do comprovante no servidor (srv/lib/receipts.js). */
    function receiptUrl(sChargeId) {
      return "/charges/" + encodeURIComponent(sChargeId) + "/receipt";
    }

    return BaseController.extend("futebol.player.controller.ChargeDetail", {
      onInit: function () {
        this._oViewModel = new JSONModel({ requireReceipt: true });
        this.setModel(this._oViewModel, "chargeDetailView");
        this.getRouter().getRoute("chargeDetail").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function (oEvent) {
        this._sChargeId = oEvent.getParameter("arguments").chargeId;
        var oModel = this.getModel();
        oModel.metadataLoaded().then(
          function () {
            // A regra "exigir comprovante" vem da configuração do grupo.
            oModel.read("/PublicSettings(1)", {
              urlParameters: { $select: "ID,requireReceipt" },
              success: function (oData) {
                this._oViewModel.setProperty("/requireReceipt", oData.requireReceipt !== false);
              }.bind(this)
            });
            var sPath = oModel.createKey("/MyCharges", { ID: this._sChargeId });
            this.getView().bindElement({
              path: sPath,
              events: {
                dataRequested: this._setBusy.bind(this, true),
                dataReceived: function (oEvt) {
                  this._setBusy(false);
                  // ID inválido ou cobrança de outro jogador: 404 do servidor.
                  if (!oEvt.getParameter("data")) {
                    this.getRouter().getTargets().display("notFound");
                    return;
                  }
                  this._showReceipt();
                  this._focusPayment();
                }.bind(this),
                change: this._showReceipt.bind(this)
              }
            });
            this.getView().getElementBinding().refresh(true);
          }.bind(this)
        );
      },

      onGoCharges: function () {
        this.navTo("charges");
      },

      money: function (vAmount) {
        return MONEY.format(Number(vAmount) || 0);
      },

      /** "R$ 80,00", como no app do banco. */
      moneyText: function (vAmount) {
        return vAmount === null || vAmount === undefined ? "" : "R$\u00a0" + MONEY.format(Number(vAmount) || 0);
      },

      formatMessage: function (sPattern, sValue) {
        return sPattern ? sPattern.replace("{0}", sValue || "") : "";
      },

      /** Copia o código para colar no app do banco. */
      onCopy: function () {
        var sCode = this._row().pixCopyPaste;
        var fnDone = function () {
          MessageToast.show(this.getText("charge.copied"));
        }.bind(this);
        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(sCode).then(fnDone, this._copyFallback.bind(this, fnDone));
        } else {
          this._copyFallback(fnDone);
        }
      },

      /** Sem a API de área de transferência: seleciona o campo e usa o copiar do navegador. */
      _copyFallback: function (fnDone) {
        var oInput = this.byId("pixCode").getFocusDomRef();
        oInput.removeAttribute("readonly");
        oInput.select();
        var bOk = document.execCommand && document.execCommand("copy");
        oInput.setAttribute("readonly", "readonly");
        if (bOk) {
          fnDone();
        } else {
          MessageToast.show(this.getText("charge.copyManually"));
        }
      },

      /** Arquivo escolhido: reduz (foto) ou confere (PDF) e envia na hora. */
      onReceiptChosen: function (oEvent) {
        var oItem = oEvent.getParameter("item");
        var oFile = oItem.getFileObject();
        var oSet = this.byId("receiptSet");
        oSet.removeIncompleteItem(oItem);
        oItem.destroy();
        if (!oFile) {
          return;
        }
        oSet.setBusy(true);
        fileUpload
          .prepare(oFile)
          .then(
            function (oBlob) {
              return fileUpload.put(receiptUrl(this._sChargeId), oBlob);
            }.bind(this)
          )
          .then(
            function () {
              oSet.setBusy(false);
              MessageToast.show(this.getText("receipt.sent"));
              this.getView().getElementBinding().refresh(true);
            }.bind(this)
          )
          .catch(
            function (oError) {
              oSet.setBusy(false);
              MessageBox.error(oError.i18nKey ? this.getText(oError.i18nKey) : oError.message);
            }.bind(this)
          );
      },

      onWrongType: function () {
        MessageBox.error(this.getText("upload.wrongType"));
      },

      /** "Já paguei": vai para Em análise e os admins são avisados. */
      onInform: function () {
        var sAction = this.getText("charge.inform");
        MessageBox.confirm(this.getText("charge.informConfirm", [this.money(this._row().amount)]), {
          title: sAction,
          actions: [sAction, MessageBox.Action.CANCEL],
          emphasizedAction: sAction,
          onClose: function (sChosen) {
            if (sChosen !== sAction) {
              return;
            }
            this.callAction("MyCharges_informPayment", { ID: this._sChargeId }).then(
              function () {
                MessageToast.show(this.getText("charge.informed"));
                this.getView().getElementBinding().refresh(true);
              }.bind(this),
              function () {
                // O callAction já mostrou o erro.
              }
            );
          }.bind(this)
        });
      },

      /**
       * Cobrança em aberto: a página já abre em "Pagar com PIX" (no celular, sem
       * rolar além dos Dados). Paga, em análise ou cancelada: fica nos Dados.
       */
      _focusPayment: function () {
        var oRow = this._row();
        var oPage = this.byId("page");
        oPage.setSelectedSection(oRow && oRow.payable && oRow.pixCopyPaste ? this.byId("secPix") : this.byId("secData"));
      },

      /** O comprovante já enviado aparece como item do UploadSet, com link para abrir. */
      _showReceipt: function () {
        var oRow = this._row();
        var oSet = this.byId("receiptSet");
        oSet.destroyItems();
        if (!oRow || !oRow.hasReceipt) {
          return;
        }
        oSet.addItem(
          new UploadSetItem({
            fileName: this.getText("receipt.fileName", [EXTENSION[oRow.receiptMimeType] || ""]),
            mediaType: oRow.receiptMimeType,
            url: receiptUrl(oRow.ID),
            uploadState: "Complete",
            visibleEdit: false,
            visibleRemove: false
          })
        );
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
