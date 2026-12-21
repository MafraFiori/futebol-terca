// Base de todos os controllers (issue #8; seção 6.0): atalhos para modelo,
// textos e navegação, chamada de actions do backend e exibição de erros.
sap.ui.define(
  [
    "sap/ui/core/mvc/Controller",
    "sap/ui/core/UIComponent",
    "sap/ui/core/routing/History",
    "sap/ui/core/Messaging",
    "sap/m/MessageBox",
    "sap/m/MessagePopover",
    "sap/m/MessageItem",
    "../model/formatter",
    "../model/errors",
    "sap/ui/core/format/NumberFormat",
    "sap/ui/core/format/DateFormat",
    "sap/ui/model/json/JSONModel"
  ],
  function (Controller, UIComponent, History, Messaging, MessageBox, MessagePopover, MessageItem, formatter, errors, NumberFormat, DateFormat, JSONModel) {
    "use strict";

    var SHORT_DAY = DateFormat.getDateInstance({ pattern: "dd/MM", UTC: true });
    var ONE_DECIMAL = NumberFormat.getFloatInstance({ minFractionDigits: 1, maxFractionDigits: 1 });

    return Controller.extend("futebol.common.controller.BaseController", {
      formatter: formatter,

      getRouter: function () {
        return UIComponent.getRouterFor(this);
      },

      getModel: function (sName) {
        return this.getView().getModel(sName) || this.getOwnerComponent().getModel(sName);
      },

      setModel: function (oModel, sName) {
        this.getView().setModel(oModel, sName);
        return this;
      },

      /** Texto do i18n (o do app, completado pelo de app/common). */
      getText: function (sKey, aArgs) {
        return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(sKey, aArgs);
      },

      navTo: function (sRoute, oParams, bReplace) {
        this.getRouter().navTo(sRoute, oParams || {}, undefined, !!bReplace);
      },

      /** Volta no histórico; se a página foi aberta direto, vai para a rota indicada. */
      navBack: function (sFallbackRoute) {
        if (History.getInstance().getPreviousHash() !== undefined) {
          window.history.go(-1);
        } else {
          this.navTo(sFallbackRoute || this.getOwnerComponent().getHomeRoute(), {}, true);
        }
      },

      /**
       * Chama uma action do backend (function import do OData V2) com POST.
       * Deixa a view ocupada enquanto espera e mostra o erro do servidor.
       * @param {string} sName nome da action, ex.: "confirmar"
       * @param {object} [oParams] parâmetros (urlParameters)
       * @param {object} [oOptions] model: nome do modelo; silent: não mostrar o erro
       * @returns {Promise<object>} o retorno da action, já sem o invólucro { nomeDaAction: ... } do V2
       */
      callAction: function (sName, oParams, oOptions) {
        oOptions = oOptions || {};
        var oModel = this.getModel(oOptions.model);
        var oView = this.getView();
        oView.setBusy(true);
        return new Promise(
          function (resolve, reject) {
            oModel.callFunction("/" + sName, {
              method: "POST",
              // Grupo próprio, que não é adiado: sem groupId, o V2 põe a chamada no
              // grupo "changes" (deferred) e ela esperaria um submitChanges.
              groupId: "actions",
              urlParameters: oParams || {},
              success: function (oData) {
                oView.setBusy(false);
                // O V2 devolve retorno complexo como { login: {...} }
                resolve(oData && oData[sName] !== undefined ? oData[sName] : oData);
              },
              error: function (oError) {
                oView.setBusy(false);
                if (!oOptions.silent) {
                  this.showError(oError);
                }
                reject(oError);
              }.bind(this)
            });
          }.bind(this)
        );
      },

      /**
       * Chama uma action do AuthService com os dados no corpo (nunca na URL).
       * @param {string} sName nome da action, ex.: "login"
       * @param {object} oData parâmetros
       * @param {object} [oOptions] silent: não mostrar o erro (quem chama trata)
       * @returns {Promise<object>} o retorno da action; rejeita com { statusCode, responseText }
       */
      authAction: function (sName, oData, oOptions) {
        return this._postAction("/odata/v4/auth/" + sName, oData, oOptions);
      },

      /** Action do AccountService (multi-grupo, #50): criar grupo, trocar de grupo. Mesmo contrato do authAction. */
      accountAction: function (sName, oData, oOptions) {
        return this._postAction("/odata/v4/account/" + sName, oData, oOptions);
      },

      _postAction: function (sUrl, oData, oOptions) {
        var oView = this.getView();
        oView.setBusy(true);
        return fetch(sUrl, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(oData || {})
        })
          .catch(function () {
            return { ok: false, status: 0, text: function () { return Promise.resolve(""); } };
          })
          .then(
            function (oRes) {
              return oRes.text().then(
                function (sText) {
                  oView.setBusy(false);
                  if (oRes.ok) {
                    return sText ? JSON.parse(sText) : {};
                  }
                  var oError = { statusCode: oRes.status, responseText: sText };
                  if (!(oOptions && oOptions.silent)) {
                    this.showError(oError);
                  }
                  throw oError;
                }.bind(this)
              );
            }.bind(this)
          );
      },

      // ---------------------------------------------------------------- excluir a conta (#54)
      // No perfil e em "Criar grupo" (conta sem grupo). Pede a senha; deu certo,
      // a sessão acaba e o app volta para o login.

      onOpenDeleteAccount: function () {
        if (!this.getModel("deleteAccount")) {
          this.setModel(new JSONModel(), "deleteAccount");
        }
        this.getModel("deleteAccount").setData({ password: "" });
        this._pDeleteAccount = this._pDeleteAccount || this.loadFragment({ name: "futebol.common.view.DeleteAccountDialog" });
        this._pDeleteAccount.then(function (oDialog) {
          oDialog.open();
        });
      },

      onCancelDeleteAccount: function () {
        this.byId("deleteAccountDialog").close();
      },

      onConfirmDeleteAccount: function () {
        var oDialog = this.byId("deleteAccountDialog");
        oDialog.setBusy(true);
        this.accountAction("deleteAccount", { password: this.getModel("deleteAccount").getProperty("/password") }).then(
          function () {
            oDialog.setBusy(false);
            oDialog.close();
            MessageBox.success(this.getText("deleteAccount.done"), {
              onClose: function () {
                window.location.replace("/player/#/login");
                window.location.reload();
              }
            });
          }.bind(this),
          function () {
            oDialog.setBusy(false); // o erro (senha errada, último admin) já apareceu
          }
        );
      },

      /** Botão de olho dentro do campo de senha: mostra ou esconde o texto. */
      onTogglePassword: function (oEvent) {
        var oInput = oEvent.getSource();
        var bHidden = oInput.getType() === "Password";
        oInput.setType(bHidden ? "Text" : "Password");
        oInput.setValueHelpIconSrc(bHidden ? "sap-icon://hide" : "sap-icon://show");
      },

      /**
       * A mesma action em várias linhas (#20: aprovar em lote). Vão todas num
       * $batch só, cada uma no seu changeset: uma que falha não desfaz as outras.
       * @param {string} sName nome da function import, ex.: "Charges_approve"
       * @param {object[]} aParams urlParameters de cada chamada
       * @returns {Promise<{ok: object[], failed: {params: object, message: string}[]}>} nunca rejeita
       */
      callActionEach: function (sName, aParams) {
        var oModel = this.getModel();
        var oView = this.getView();
        var sFallback = this.getText("error.generic");
        oView.setBusy(true);
        var aCalls = aParams.map(function (oParams, i) {
          return new Promise(function (resolve) {
            oModel.callFunction("/" + sName, {
              method: "POST",
              groupId: "actions",
              changeSetId: "each" + i,
              urlParameters: oParams,
              success: function () {
                resolve({ params: oParams, ok: true });
              },
              error: function (oError) {
                resolve({ params: oParams, ok: false, message: errors.messageOf(oError, sFallback) });
              }
            });
          });
        });
        return Promise.all(aCalls).then(function (aResults) {
          oView.setBusy(false);
          return {
            ok: aResults.filter(function (r) {
              return r.ok;
            }),
            failed: aResults.filter(function (r) {
              return !r.ok;
            })
          };
        });
      },

      // As telas comuns aos dois apps (Dia do jogo, gols) falam sempre com o
      // PlayerService: no app do admin ele é o modelo "player" (BaseComponent).

      /** Modelo do PlayerService neste app. */
      _service: function () {
        return this.getModel("player") || this.getModel();
      },

      _call: function (sAction, oParams) {
        return this.callAction(sAction, oParams, { model: this.getModel("player") ? "player" : undefined });
      },

      _read: function (sPath, mParams) {
        return new Promise(
          function (resolve, reject) {
            this._service().read(sPath, Object.assign({ success: resolve, error: reject }, mParams));
          }.bind(this)
        );
      },

      // Times (#31): usados pelo fragmento Teams, que está em três telas. Só o Dia
      // do jogo troca jogadores e redefine onTeamMemberPress.
      teamHint: function (nAverage, aMembers) {
        var iCount = (aMembers || []).length;
        var sAverage = ONE_DECIMAL.format(Number(nAverage) || 0);
        return iCount === 1 ? this.getText("teams.hintOne", [sAverage]) : this.getText("teams.hint", [iCount, sAverage]);
      },

      onTeamMemberPress: function () {},

      /**
       * Datas "dd/MM" no eixo de um SmartChart já inicializado. O texto padrão usa o
       * fuso do navegador, e a data do OData V2 é meia-noite UTC: no Brasil, o gráfico
       * mostraria o dia anterior. Espera o primeiro desenho: antes dele, o SmartChart
       * descarta ajustes e pode ficar preso no aviso de "sem dados".
       * @returns {Promise<sap.chart.Chart>} o gráfico interno, já desenhado
       */
      _shortChartDates: function (oSmartChart, sDimension) {
        return oSmartChart.getChartAsync().then(function (oChart) {
          return new Promise(function (resolve) {
            oChart.attachEventOnce("renderComplete", function () {
              var oDimension = oChart.getDimensionByName(sDimension);
              if (oDimension) {
                oDimension.setTextFormatter(function (vDate) {
                  return vDate ? SHORT_DAY.format(new Date(vDate)) : "";
                });
              }
              resolve(oChart);
            });
          });
        });
      },

      /** Caixa de erro com a mensagem do backend, ou uma genérica. */
      showError: function (oError) {
        MessageBox.error(errors.messageOf(oError, this.getText("error.generic")));
      },

      /**
       * Lista das mensagens que o backend mandou (header sap-message) e dos erros
       * de validação. Use num botão: press=".onOpenMessages".
       */
      onOpenMessages: function (oEvent) {
        if (!this._oMessagePopover) {
          this._oMessagePopover = new MessagePopover({
            items: {
              path: "message>/",
              template: new MessageItem({
                type: "{message>type}",
                title: "{message>message}",
                description: "{message>description}"
              })
            }
          });
          this._oMessagePopover.setModel(Messaging.getMessageModel(), "message");
          this.getView().addDependent(this._oMessagePopover);
        }
        this._oMessagePopover.toggle(oEvent.getSource());
      }
    });
  }
);
