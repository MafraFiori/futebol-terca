// Detalhe do jogador (issue #12): ObjectPage ligado a /Players(guid'...'),
// edição no grupo adiado "changes" (submitChanges/resetChanges).
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Messaging",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "futebol/common/model/errors",
    "./ResultDialogs"
  ],
  function (BaseController, JSONModel, Messaging, MessageToast, MessageBox, errors, ResultDialogs) {
    "use strict";

    return BaseController.extend("futebol.admin.controller.PlayerDetail", {
      onInit: function () {
        this._oViewModel = new JSONModel({ editable: false });
        this.setModel(this._oViewModel, "detailView");
        this.setModel(Messaging.getMessageModel(), "message");
        // Os SmartFields avisam erro de formato e as mensagens do backend aparecem nos campos.
        Messaging.registerObject(this.getView(), true);
        this.getRouter().getRoute("playerDetail").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function (oEvent) {
        var sId = oEvent.getParameter("arguments").playerId;
        var oModel = this.getModel();
        // Saiu no meio de uma edição e voltou: começa limpo.
        this._discard();
        oModel.metadataLoaded().then(
          function () {
            var sPath = oModel.createKey("/Players", { ID: sId });
            // Já está no modelo (veio da lista ou do cadastro)? Os campos calculados
            // e o status podem ter mudado (ex.: convite enviado logo após cadastrar).
            var bCached = !!oModel.getObject(sPath);
            this.getView().bindElement({
              path: sPath,
              events: {
                dataRequested: this._setBusy.bind(this, true),
                dataReceived: function (oEvent) {
                  this._setBusy(false);
                  if (!oEvent.getParameter("data")) {
                    this.getRouter().getTargets().display("notFound");
                  }
                }.bind(this)
              }
            });
            if (bCached) {
              this.getView().getElementBinding().refresh(true);
            }
          }.bind(this)
        );
      },

      onEdit: function () {
        Messaging.removeAllMessages();
        this._oViewModel.setProperty("/editable", true);
      },

      onSave: function () {
        var oModel = this.getModel();
        this.byId("playerForm")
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
              this._setBusy(true);
              oModel.submitChanges({
                groupId: "changes",
                success: function (oData) {
                  this._setBusy(false);
                  var sError = errors.batchMessage(oData, this.getText("error.generic"));
                  if (sError) {
                    // Continua editando com as alterações, para o admin corrigir.
                    MessageBox.error(sError);
                    return;
                  }
                  this._oViewModel.setProperty("/editable", false);
                  MessageToast.show(this.getText("player.saved"));
                  // Textos (Tipo, Posição) e colunas calculadas vêm do servidor.
                  this.getView().getElementBinding().refresh(true);
                }.bind(this),
                error: function (oError) {
                  this._setBusy(false);
                  this.showError(oError);
                }.bind(this)
              });
            }.bind(this)
          );
      },

      onCancel: function () {
        this._discard();
      },

      onGoList: function () {
        this.navTo("players");
      },

      // ---------- Ações do jogador (#13) ----------

      onInvite: function () {
        this._invite("Players_invite");
      },

      onResendInvitation: function () {
        this._invite("Players_resendInvitation");
      },

      onResetPassword: function () {
        // Conta também em outro grupo (#51, decisão M6): o servidor não gera senha
        // temporária e manda o link de senha nova para o e-mail da pessoa.
        var bShared = this.getView().getBindingContext().getProperty("personalFieldControl") === 1;
        this._confirm(bShared ? "player.confirmSendReset" : "player.confirmResetPassword", "player.resetPassword").then(
          function () {
            return this._run("Players_resetPassword").then(
              function (oResult) {
                if (oResult && oResult.password) {
                  ResultDialogs.temporaryPassword(this, this._name(), oResult.password);
                } else {
                  MessageBox.success(this.getText("player.resetSent", [this._name(), oResult && oResult.resetSentTo]));
                }
              }.bind(this)
            );
          }.bind(this)
        );
      },

      onMakeAdmin: function () {
        this._confirm("player.confirmMakeAdmin", "player.makeAdmin").then(
          this._runWithToast.bind(this, "Players_makeAdmin", "player.madeAdmin")
        );
      },

      onRemoveAdmin: function () {
        var bSelf = this._id() === this.getModel("session").getProperty("/id");
        this._confirm(bSelf ? "player.confirmRemoveSelfAdmin" : "player.confirmRemoveAdmin", "player.removeAdmin").then(
          function () {
            return this._run("Players_removeAdmin").then(function () {
              if (bSelf) {
                // Sem o papel Admin este app não abre mais: vai para a área do jogador.
                window.location.replace("/player/");
              }
            });
          }.bind(this)
        ).then(
          function () {
            if (!bSelf) {
              MessageToast.show(this.getText("player.removedAdmin"));
            }
          }.bind(this)
        );
      },

      onDeactivate: function () {
        this._confirm("player.confirmDeactivate", "player.deactivate").then(
          this._runWithToast.bind(this, "Players_deactivate", "player.deactivated")
        );
      },

      onReactivate: function () {
        this._runWithToast("Players_reactivate", "player.reactivated");
      },

      /** Abonar a última falta (#35): tira também a multa em aberto e a suspensão. */
      onExcuseAbsence: function () {
        this._confirm("player.confirmExcuse", "player.excuse")
          .then(this._run.bind(this, "Players_excuseAbsence"))
          .then(
            function (oResult) {
              MessageToast.show(this.getText("player.excused", [oResult.title]));
            }.bind(this)
          );
      },

      _invite: function (sAction) {
        this._run(sAction).then(
          function (oResult) {
            ResultDialogs.invitation(this, oResult);
          }.bind(this)
        );
      },

      /**
       * Chama a action do jogador aberto e recarrega o detalhe (status, botões).
       * Se falhar, o callAction já mostrou o erro: a promise fica pendente para
       * o resto da cadeia (diálogo, toast) não rodar, sem rejeição solta no console.
       */
      _run: function (sAction) {
        return this.callAction(sAction, { ID: this._id() }).then(
          function (oResult) {
            this.getView().getElementBinding().refresh(true);
            return oResult;
          }.bind(this),
          function () {
            return new Promise(function () {});
          }
        );
      },

      _runWithToast: function (sAction, sToastKey) {
        return this._run(sAction).then(
          function () {
            MessageToast.show(this.getText(sToastKey));
          }.bind(this)
        );
      },

      /** Confirmação com o nome do jogador; resolve só se o admin confirmar. */
      _confirm: function (sTextKey, sActionKey) {
        var sAction = this.getText(sActionKey);
        return new Promise(
          function (resolve) {
            MessageBox.confirm(this.getText(sTextKey, [this._name()]), {
              title: sAction,
              actions: [sAction, MessageBox.Action.CANCEL],
              emphasizedAction: sAction,
              onClose: function (sChosen) {
                if (sChosen === sAction) {
                  resolve();
                }
              }
            });
          }.bind(this)
        );
      },

      _id: function () {
        return this.getView().getBindingContext().getProperty("ID");
      },

      _name: function () {
        var oContext = this.getView().getBindingContext();
        return oContext.getProperty("nickname") || oContext.getProperty("fullName");
      },

      _discard: function () {
        var oModel = this.getModel();
        if (oModel && oModel.hasPendingChanges()) {
          oModel.resetChanges();
        }
        Messaging.removeAllMessages();
        this._oViewModel.setProperty("/editable", false);
      },

      _setBusy: function (bBusy) {
        this.byId("page").setBusy(bBusy);
      }
    });
  }
);
