// Meu perfil (issue #45): edição no grupo adiado "changes", foto e senha.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Messaging",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "futebol/common/model/errors",
    "futebol/common/model/fileUpload",
    "futebol/common/model/session"
  ],
  function (BaseController, JSONModel, Messaging, MessageToast, MessageBox, errors, fileUpload, session) {
    "use strict";

    return BaseController.extend("futebol.player.controller.Profile", {
      onInit: function () {
        this._oViewModel = new JSONModel({ editable: false, password: {} });
        this.setModel(this._oViewModel, "profileView");
        Messaging.registerObject(this.getView(), true);
        this.getRouter().getRoute("profile").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function () {
        var oModel = this.getModel();
        this._discard(); // saiu no meio de uma edição e voltou
        oModel.metadataLoaded().then(
          function () {
            var sId = this.getModel("session").getProperty("/id");
            this.getView().bindElement({ path: oModel.createKey("/Me", { ID: sId }) });
            this._refresh();
          }.bind(this)
        );
      },

      onEdit: function () {
        this._oViewModel.setProperty("/editable", true);
      },

      onCancel: function () {
        this._discard();
      },

      onSave: function () {
        var oModel = this.getModel();
        var oPage = this.byId("page");
        this.byId("profileForm")
          .check()
          .then(
            function (aErrors) {
              if (aErrors.length) {
                return;
              }
              if (!oModel.hasPendingChanges()) {
                this._oViewModel.setProperty("/editable", false);
                return;
              }
              oPage.setBusy(true);
              oModel.submitChanges({
                groupId: "changes",
                success: function (oData) {
                  oPage.setBusy(false);
                  var sError = errors.batchMessage(oData, this.getText("error.generic"));
                  if (sError) {
                    MessageBox.error(sError); // continua editando, com o que foi digitado
                    return;
                  }
                  this._oViewModel.setProperty("/editable", false);
                  MessageToast.show(this.getText("profile.saved"));
                  this._refresh();
                }.bind(this),
                error: function (oError) {
                  oPage.setBusy(false);
                  this.showError(oError);
                }.bind(this)
              });
            }.bind(this)
          );
      },

      _discard: function () {
        var oModel = this.getModel();
        if (oModel && oModel.hasPendingChanges()) {
          oModel.resetChanges(undefined, true);
        }
        Messaging.removeAllMessages();
        this._oViewModel.setProperty("/editable", false);
      },

      _refresh: function () {
        this.getView().getElementBinding().refresh(true);
      },

      // ---------------------------------------------------------------- foto

      onPhotoChange: function (oEvent) {
        var oFile = oEvent.getParameter("files") && oEvent.getParameter("files")[0];
        oEvent.getSource().clear();
        if (!oFile) {
          return;
        }
        this._photo(
          fileUpload.prepareAvatar(oFile).then(function (oBlob) {
            return fileUpload.put("/me/photo", oBlob);
          })
        );
      },

      onPhotoWrongType: function () {
        MessageBox.error(this.getText("upload.imageOnly"));
      },

      onRemovePhoto: function () {
        this._photo(
          fetch("/me/photo", { method: "DELETE", credentials: "same-origin" }).then(
            function (oResponse) {
              if (!oResponse.ok) {
                throw new Error(this.getText("error.generic"));
              }
            }.bind(this)
          )
        );
      },

      _photo: function (oPromise) {
        var oPage = this.byId("page");
        oPage.setBusy(true);
        oPromise
          .then(session.load.bind(session)) // o avatar do topo também muda
          .then(
            function () {
              MessageToast.show(this.getText("profile.photoSaved"));
              this._refresh();
            }.bind(this)
          )
          .catch(
            function (oError) {
              MessageBox.error(oError.i18nKey ? this.getText(oError.i18nKey) : oError.message);
            }.bind(this)
          )
          .finally(function () {
            oPage.setBusy(false);
          });
      },

      // ---------------------------------------------------------------- senha

      // Sair do grupo (#54): o membro fica inativo; a sessão vai para outro grupo
      // da conta ou para "Criar grupo". Excluir a conta fica no BaseController.
      onLeaveGroup: function () {
        var sLeave = this.getText("profile.leaveGroup");
        MessageBox.confirm(this.getText("profile.confirmLeave", [this.getModel("session").getProperty("/groupName")]), {
          title: sLeave,
          actions: [sLeave, MessageBox.Action.CANCEL],
          emphasizedAction: sLeave,
          onClose: function (sAction) {
            if (sAction !== sLeave) {
              return;
            }
            this.accountAction("leaveGroup", {}).then(function () {
              window.location.replace(window.location.pathname + "#/");
              window.location.reload();
            });
          }.bind(this)
        });
      },

      onChangePassword: function () {
        this._pPassword = this._pPassword || this.loadFragment({ name: "futebol.player.view.PasswordDialog" });
        this._pPassword.then(function (oDialog) {
          oDialog.open();
        });
      },

      onSavePassword: function () {
        var oPassword = this._oViewModel.getProperty("/password");
        if (!oPassword.current || !oPassword.next || !oPassword.confirmation) {
          MessageToast.show(this.getText("auth.fillAll"));
          return;
        }
        if (oPassword.next !== oPassword.confirmation) {
          MessageToast.show(this.getText("auth.confirmationMismatch"));
          return;
        }
        this.authAction("changePassword", { currentPassword: oPassword.current, newPassword: oPassword.next }).then(
          function () {
            this.onCancelPassword();
            MessageToast.show(this.getText("auth.changePassword.done"));
          }.bind(this),
          function () {} // o authAction já mostrou o erro; o diálogo continua aberto
        );
      },

      onCancelPassword: function () {
        this.byId("passwordDialog").close();
      },

      // ---------------------------------------------------------------- dados da conta (#55)

      onOpenAccountData: function () {
        var oCtx = this.getView().getBindingContext();
        this._oViewModel.setProperty("/account", {
          fullName: oCtx.getProperty("fullName"),
          birthDate: this._isoDate(oCtx.getProperty("birthDate")),
          cpf: "",
          password: ""
        });
        this._pAccountData = this._pAccountData || this.loadFragment({ name: "futebol.player.view.AccountDataDialog" });
        this._pAccountData.then(function (oDialog) {
          oDialog.open();
        });
      },

      // O V2 entrega Edm.DateTime como Date (meia-noite UTC).
      _isoDate: function (vDate) {
        return vDate instanceof Date ? vDate.toISOString().slice(0, 10) : vDate || "";
      },

      onSaveAccountData: function () {
        var oData = this._oViewModel.getProperty("/account");
        var oCtx = this.getView().getBindingContext();
        if (!oData.fullName || !oData.birthDate || !oData.password) {
          MessageToast.show(this.getText("auth.fillAll"));
          return;
        }
        // Só o que mudou; CPF vazio = continua o mesmo.
        var oBody = { password: oData.password };
        if (oData.fullName.trim() !== oCtx.getProperty("fullName")) {
          oBody.fullName = oData.fullName.trim();
        }
        if (oData.birthDate !== this._isoDate(oCtx.getProperty("birthDate"))) {
          oBody.birthDate = oData.birthDate;
        }
        if (oData.cpf && oData.cpf.trim()) {
          oBody.cpf = oData.cpf.trim();
        }
        this.accountAction("updateAccount", oBody).then(
          function (oResult) {
            this.byId("accountDataDialog").close();
            var bChanged = oResult && oResult.value && oResult.value.length > 0;
            MessageToast.show(this.getText(bChanged ? "profile.fixDataDone" : "profile.nothingChanged"));
            if (bChanged) {
              this._refresh();
              session.load(); // nome no avatar e no menu
            }
          }.bind(this),
          function () {} // o erro já apareceu; o diálogo continua aberto
        );
      },

      onCancelAccountData: function () {
        this.byId("accountDataDialog").close();
      },

      onOpenEmailChange: function () {
        this._oViewModel.setProperty("/emailChange", { newEmail: "", password: "" });
        this._pEmailChange = this._pEmailChange || this.loadFragment({ name: "futebol.player.view.EmailChangeDialog" });
        this._pEmailChange.then(function (oDialog) {
          oDialog.open();
        });
      },

      onSendEmailChange: function () {
        var oData = this._oViewModel.getProperty("/emailChange");
        if (!oData.newEmail || !oData.password) {
          MessageToast.show(this.getText("auth.fillAll"));
          return;
        }
        var sEmail = oData.newEmail.trim().toLowerCase();
        this.accountAction("requestEmailChange", { newEmail: sEmail, password: oData.password }).then(
          function () {
            this.byId("emailChangeDialog").close();
            MessageBox.information(this.getText("profile.changeEmailSent", [sEmail]));
          }.bind(this),
          function () {}
        );
      },

      onCancelEmailChange: function () {
        this.byId("emailChangeDialog").close();
      },

      /** A senha digitada não fica guardada na tela. */
      onAccountDialogClosed: function () {
        this._oViewModel.setProperty("/account/password", "");
        this._oViewModel.setProperty("/emailChange/password", "");
      },

      /** Nenhuma senha fica guardada na tela, nem um campo aberto com o texto à vista. */
      onPasswordClosed: function () {
        this._oViewModel.setProperty("/password", {});
        ["pwCurrent", "pwNew", "pwConfirm"].forEach(function (sId) {
          this.byId(sId).setType("Password").setValueHelpIconSrc("sap-icon://show");
        }, this);
      }
    });
  }
);
