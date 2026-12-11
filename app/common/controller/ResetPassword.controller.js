// Redefinir senha pelo link do e-mail, redefinir/{token} (issue #9; seção 6.2).
// O servidor já inicia a sessão: depois de salvar, o jogador cai direto no app.
sap.ui.define(["./AuthBase"], function (AuthBase) {
  "use strict";

  return AuthBase.extend("futebol.common.controller.ResetPassword", {
    ROUTE: "resetPassword",

    onSave: function () {
      if (!this.requireFilled(["newPassword", "confirmation"]) || !this.requireConfirmation()) {
        return;
      }
      this.authAction("resetPassword", {
        token: this._oArgs.token,
        newPassword: this._oContext.getProperty("newPassword")
      }).then(
        function () {
          this.getOwnerComponent().startSession();
        }.bind(this)
      );
    }
  });
});
