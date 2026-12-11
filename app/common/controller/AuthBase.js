// Base das telas públicas: login, esqueci a senha, redefinir senha e convite
// (issue #9; seção 6.2). As quatro usam o modelo "auth" (AuthService, anônimo)
// como modelo padrão da view, ligado a um rascunho local de Credentials criado
// com createEntry e NUNCA enviado: ele só dá labels e tipos ao SmartForm.
//
// Os dados vão para o servidor por authAction: POST na action V4 com JSON no
// corpo. NÃO pelo callFunction do V2, que põe os parâmetros na URL
// (?password=...): a URL vai parar nos logs do servidor e do Render.
sap.ui.define(["./BaseController", "sap/m/MessageToast", "../model/errors"], function (BaseController, MessageToast, errors) {
  "use strict";

  return BaseController.extend("futebol.common.controller.AuthBase", {
    /** Nome da rota da tela (cada subclasse define). */
    ROUTE: "",

    onInit: function () {
      this.getView().addStyleClass(this.getOwnerComponent().getContentDensityClass());
      this.setModel(this.getOwnerComponent().getModel("auth"));
      this.getRouter().getRoute(this.ROUTE).attachPatternMatched(this._onRouteMatched, this);
    },

    _onRouteMatched: function (oEvent) {
      this._oArgs = oEvent.getParameter("arguments");
      var oModel = this.getModel();
      oModel.metadataLoaded().then(
        function () {
          // Formulário limpo a cada visita (nada de senha da vez anterior).
          if (this._oContext) {
            oModel.deleteCreatedEntry(this._oContext);
          }
          this._oContext = oModel.createEntry("/Credentials", { properties: { lgpdAccepted: false } });
          this.getView().setBindingContext(this._oContext);
          // Cursor já no primeiro campo (cada view marca o seu com id="firstField").
          setTimeout(
            function () {
              var oField = this.byId("firstField");
              if (oField) {
                oField.focus();
              }
            }.bind(this),
            300
          );
        }.bind(this)
      );
    },

    /**
     * Chama uma action do AuthService com os dados no corpo (nunca na URL).
     * @param {string} sName nome da action, ex.: "login"
     * @param {object} oData parâmetros
     * @param {object} [oOptions] silent: não mostrar o erro (quem chama trata)
     * @returns {Promise<object>} o retorno da action; rejeita com { statusCode, responseText }
     */
    authAction: function (sName, oData, oOptions) {
      var oView = this.getView();
      oView.setBusy(true);
      return fetch("/odata/v4/auth/" + sName, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(oData || {})
      })
        .catch(function () {
          return { ok: false, status: 0, text: function () { return Promise.resolve(""); } };
        })
        .then(
          function (oRes) {
            return oRes.text().then(
              function (sText) {
                oView.setBusy(false);
                if (oRes.ok) {
                  return sText ? JSON.parse(sText) : {};
                }
                var oError = { statusCode: oRes.status, responseText: sText };
                if (!(oOptions && oOptions.silent)) {
                  this.showError(oError);
                }
                throw oError;
              }.bind(this)
            );
          }.bind(this)
        );
    },

    /** Data do DatePicker (meia-noite UTC) no formato do OData V4: AAAA-MM-DD. */
    isoDate: function (oDate) {
      return oDate instanceof Date ? oDate.toISOString().slice(0, 10) : oDate;
    },

    /** Mensagem do backend ou o texto padrão. */
    messageOf: function (oError) {
      return errors.messageOf(oError, this.getText("error.generic"));
    },

    /** Valor de um campo do formulário (texto sem espaços nas pontas). */
    value: function (sField) {
      var vValue = this._oContext && this._oContext.getProperty(sField);
      return typeof vValue === "string" ? vValue.trim() : vValue;
    },

    /** true se todos os campos estão preenchidos; senão avisa e devolve false. */
    requireFilled: function (aFields) {
      var bOk = aFields.every(
        function (sField) {
          return !!this.value(sField);
        }.bind(this)
      );
      if (!bOk) {
        MessageToast.show(this.getText("auth.fillAll"));
      }
      return bOk;
    },

    /** Nova senha e confirmação iguais; senão avisa e devolve false. */
    requireConfirmation: function () {
      if (this.value("newPassword") !== this.value("confirmation")) {
        MessageToast.show(this.getText("auth.confirmationMismatch"));
        return false;
      }
      return true;
    },

    /** Botão de olho dentro do campo de senha: mostra ou esconde o texto. */
    onTogglePassword: function (oEvent) {
      var oInput = oEvent.getSource();
      var bHidden = oInput.getType() === "Password";
      oInput.setType(bHidden ? "Text" : "Password");
      oInput.setValueHelpIconSrc(bHidden ? "sap-icon://hide" : "sap-icon://show");
    },

    onGoLogin: function () {
      this.navTo("login");
    },

    onGoForgot: function () {
      this.navTo("forgotPassword");
    }
  });
});
