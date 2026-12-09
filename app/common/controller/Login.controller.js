// Tela de login (issue #9; seção 6.2). Se o servidor pedir troca de senha
// (mustChangePassword, depois de uma senha temporária do admin), abre o diálogo.
sap.ui.define(
  ["./AuthBase", "sap/ui/core/Fragment", "sap/m/MessageBox", "sap/m/MessageToast"],
  function (AuthBase, Fragment, MessageBox, MessageToast) {
    "use strict";

    return AuthBase.extend("futebol.common.controller.Login", {
      ROUTE: "login",

      onLogin: function () {
        if (!this.requireFilled(["email", "password"])) {
          return;
        }
        var sPassword = this._oContext.getProperty("password"); // senha sem trim
        this.authAction("login", { email: this.value("email"), password: sPassword }, { silent: true }).then(
          function (oResult) {
            if (oResult && oResult.mustChangePassword) {
              this._openChangePassword(sPassword);
            } else {
              this.getOwnerComponent().startSession();
            }
          }.bind(this),
          function (oError) {
            // O CAP troca o corpo de todo 401 por "Unauthorized": o texto vem do i18n.
            if (Number(oError.statusCode) === 401) {
              MessageBox.error(this.getText("auth.login.invalid"));
            } else {
              this.showError(oError);
            }
          }.bind(this)
        );
      },

      _openChangePassword: function (sCurrentPassword) {
        this._sCurrentPassword = sCurrentPassword;
        if (!this._pDialog) {
          this._pDialog = Fragment.load({
            id: this.getView().getId(),
            name: "futebol.common.view.ChangePasswordDialog",
            controller: this
          }).then(
            function (oDialog) {
              this.getView().addDependent(oDialog);
              return oDialog;
            }.bind(this)
          );
        }
        this._pDialog.then(function (oDialog) {
          oDialog.open();
        });
      },

      // Sem botão de cancelar e sem fechar pelo Esc: a troca é obrigatória.
      onChangePasswordEscape: function (oPromise) {
        oPromise.reject();
      },

      onChangePasswordSave: function () {
        if (!this.requireFilled(["newPassword", "confirmation"]) || !this.requireConfirmation()) {
          return;
        }
        this.authAction("changePassword", {
          currentPassword: this._sCurrentPassword,
          newPassword: this._oContext.getProperty("newPassword")
        }).then(
          function () {
            this._sCurrentPassword = null;
            this.byId("changePasswordDialog").close();
            MessageToast.show(this.getText("auth.changePassword.done"));
            this.getOwnerComponent().startSession();
          }.bind(this)
        );
      }
    });
  }
);
