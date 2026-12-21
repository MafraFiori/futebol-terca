// Criar conta (multi-grupo, #50; seção 11.5). A resposta do servidor é sempre a
// mesma, exista ou não conta com o e-mail ou o CPF: a tela mostra a mesma
// mensagem ("confira o seu e-mail") e volta para o login.
sap.ui.define(["./AuthBase", "sap/m/MessageBox", "sap/m/MessageToast"], function (AuthBase, MessageBox, MessageToast) {
  "use strict";

  return AuthBase.extend("futebol.common.controller.SignUp", {
    ROUTE: "signUp",

    onSignUp: function () {
      if (!this.requireFilled(["fullName", "email", "cpf", "birthDate", "newPassword", "confirmation"]) || !this.requireConfirmation()) {
        return;
      }
      if (!this.value("lgpdAccepted")) {
        MessageToast.show(this.getText("auth.signUp.acceptTerms"));
        return;
      }
      this.authAction("signUp", {
        fullName: this.value("fullName"),
        email: this.value("email"),
        cpf: this.value("cpf"),
        birthDate: this.isoDate(this.value("birthDate")),
        password: this._oContext.getProperty("newPassword"), // senha sem trim
        lgpdAccepted: true
      }).then(
        function () {
          MessageBox.success(this.getText("auth.signUp.sent", [this.value("email")]), { onClose: this.onGoLogin.bind(this) });
        }.bind(this)
      );
    }
  });
});
