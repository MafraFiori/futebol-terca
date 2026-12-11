// Diálogos de resultado das ações do jogador (#13), usados pela lista e pelo
// detalhe: convite enviado (com o link) e senha temporária (uma única vez).
sap.ui.define(
  ["sap/ui/core/Fragment", "sap/ui/model/json/JSONModel", "sap/ui/core/format/DateFormat", "sap/m/MessageToast"],
  function (Fragment, JSONModel, DateFormat, MessageToast) {
    "use strict";

    var oDateTime = DateFormat.getDateTimeInstance({ style: "medium" });

    function open(oController, sFragment, oData) {
      var oView = oController.getView();
      var oModel = new JSONModel(oData);
      var oHandlers = {
        onCopy: function () {
          navigator.clipboard.writeText(oModel.getProperty("/copy")).then(
            function () {
              MessageToast.show(oController.getText("copied"));
            },
            function () {
              MessageToast.show(oController.getText("copyFailed"));
            }
          );
        },
        onClose: function (oEvent) {
          oEvent.getSource().getParent().close();
        }
      };
      return Fragment.load({ name: "futebol.admin.view." + sFragment, controller: oHandlers }).then(function (oDialog) {
        oView.addDependent(oDialog);
        oDialog.setModel(oModel, "result");
        oDialog.attachAfterClose(function () {
          // Nada de senha ou link sobrando na memória depois de fechar.
          oModel.setData({});
          oDialog.destroy();
        });
        oDialog.open();
        return oDialog;
      });
    }

    return {
      /** @param {object} oResult retorno de invite/resendInvitation */
      invitation: function (oController, oResult) {
        var sUntil = oDateTime.format(new Date(oResult.expiresAt));
        return open(oController, "InvitationResultDialog", {
          emailSent: oResult.emailSent,
          link: oResult.link,
          copy: oResult.link,
          message: oController.getText(oResult.emailSent ? "invite.sent" : "invite.notSent", [oResult.email, sUntil])
        });
      },

      /** @param {string} sPassword senha temporária devolvida por resetPassword */
      temporaryPassword: function (oController, sName, sPassword) {
        return open(oController, "TemporaryPasswordDialog", {
          copy: sPassword,
          message: oController.getText("tempPassword.text", [sName])
        });
      }
    };
  }
);
