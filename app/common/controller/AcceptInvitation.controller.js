// Aceitar convite, convite/{token} (issue #9; seção 6.2). Antes de mostrar o
// formulário, pergunta ao servidor se o e-mail do convite já tem conta (#51):
// - sem conta: o jogador cria a senha e aceita os termos; a conta nasce aqui;
// - com conta: pede só a senha dela, e o convite junta a conta ao grupo.
// Nos dois casos o servidor ativa o membro e já inicia a sessão.
sap.ui.define(["./AuthBase", "sap/ui/model/json/JSONModel", "sap/m/MessageToast"], function (AuthBase, JSONModel, MessageToast) {
  "use strict";

  return AuthBase.extend("futebol.common.controller.AcceptInvitation", {
    ROUTE: "acceptInvitation",

    onInit: function () {
      AuthBase.prototype.onInit.apply(this, arguments);
      this.setModel(new JSONModel({ loading: true }), "invite");
    },

    _onRouteMatched: function () {
      AuthBase.prototype._onRouteMatched.apply(this, arguments);
      var oInvite = this.getModel("invite");
      var sDefault = this.getText("auth.invite.subtitle");
      oInvite.setData({ loading: true, hasAccount: false, subtitle: sDefault, error: "" });
      this.authAction("invitationInfo", { token: this._oArgs.token }, { silent: true }).then(
        function (oInfo) {
          oInvite.setData({
            loading: false,
            hasAccount: !!oInfo.hasAccount,
            subtitle: oInfo.groupName ? this.getText("auth.invite.subtitleGroup", [oInfo.groupName]) : sDefault,
            error: ""
          });
        }.bind(this),
        function (oError) {
          oInvite.setData({ loading: false, subtitle: sDefault, error: this.messageOf(oError) });
        }.bind(this)
      );
    },

    onAccept: function () {
      var bHasAccount = this.getModel("invite").getProperty("/hasAccount");
      if (bHasAccount) {
        if (!this.requireFilled(["password"])) {
          return;
        }
      } else if (!this.requireFilled(["newPassword", "confirmation"]) || !this.requireConfirmation()) {
        return;
      }
      if (!this.value("lgpdAccepted")) {
        MessageToast.show(this.getText("auth.invite.acceptTerms"));
        return;
      }
      this.authAction("acceptInvitation", {
        token: this._oArgs.token,
        // Senha sem trim.
        password: this._oContext.getProperty(bHasAccount ? "password" : "newPassword"),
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
