// Esqueci a senha (issue #9; seção 6.2). A resposta é sempre a mesma, confiram
// os dados ou não: a tela mostra a mesma mensagem e volta para o login.
sap.ui.define(["./AuthBase", "sap/m/MessageBox"], function (AuthBase, MessageBox) {
  "use strict";

  return AuthBase.extend("futebol.common.controller.ForgotPassword", {
    ROUTE: "forgotPassword",

    onSend: function () {
      if (!this.requireFilled(["email", "cpf", "birthDate"])) {
        return;
      }
      this.authAction("forgotPassword", {
        email: this.value("email"),
        cpf: this.value("cpf"),
        birthDate: this.isoDate(this.value("birthDate"))
      }).then(
        function () {
          MessageBox.success(this.getText("auth.forgot.sent"), { onClose: this.onGoLogin.bind(this) });
        }.bind(this)
      );
    }
  });
});
