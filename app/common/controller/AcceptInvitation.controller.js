// Aceitar convite, convite/{token} (issue #9; seção 6.2): o jogador cria a senha
// e aceita os termos (LGPD). O servidor ativa a conta e já inicia a sessão.
sap.ui.define(["./AuthBase", "sap/m/MessageToast"], function (AuthBase, MessageToast) {
  "use strict";

  return AuthBase.extend("futebol.common.controller.AcceptInvitation", {
    ROUTE: "acceptInvitation",

    onAccept: function () {
      if (!this.requireFilled(["newPassword", "confirmation"]) || !this.requireConfirmation()) {
        return;
      }
      if (!this.value("lgpdAccepted")) {
        MessageToast.show(this.getText("auth.invite.acceptTerms"));
        return;
      }
      this.authAction("acceptInvitation", {
        token: this._oArgs.token,
        password: this._oContext.getProperty("newPassword"),
        lgpdAccepted: true
      }).then(
        function () {
          MessageToast.show(this.getText("auth.invite.welcome"));
          this.getOwnerComponent().startSession();
        }.bind(this)
      );
    }
  });
});
