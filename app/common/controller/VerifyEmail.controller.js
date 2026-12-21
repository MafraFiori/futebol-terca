// Confirmar e-mail, confirmar-email/{token} (multi-grupo, #50). Ao abrir, manda
// o token; deu certo, o servidor já gravou o cookie e a sessão começa (sem
// grupo ainda: o guard leva para "Criar grupo").
sap.ui.define(["./AuthBase", "sap/ui/model/json/JSONModel", "sap/m/MessageToast"], function (AuthBase, JSONModel, MessageToast) {
  "use strict";

  return AuthBase.extend("futebol.common.controller.VerifyEmail", {
    ROUTE: "verifyEmail",

    onInit: function () {
      AuthBase.prototype.onInit.apply(this, arguments);
      this.setModel(new JSONModel({ error: "" }), "verify");
    },

    _onRouteMatched: function (oEvent) {
      this._oArgs = oEvent.getParameter("arguments");
      var oState = this.getModel("verify");
      oState.setProperty("/error", "");
      this.authAction("verifyEmail", { token: this._oArgs.token }, { silent: true }).then(
        function () {
          MessageToast.show(this.getText("auth.verify.done"));
          this.getOwnerComponent().startSession();
        }.bind(this),
        function (oError) {
          // Link aberto de novo (já usado) por quem já entrou: segue para o app.
          if (this.getModel("session").getProperty("/loggedIn")) {
            this.getRouter().navTo(this.getOwnerComponent().getHomeRoute(), {}, undefined, true);
            return;
          }
          oState.setProperty("/error", this.messageOf(oError));
        }.bind(this)
      );
    }
  });
});
