// Controller do App.view.xml dos dois apps (issue #8): ToolPage, menu lateral
// e menu do avatar. O menu e o cabeçalho somem nas rotas públicas (login...).
sap.ui.define(
  [
    "./BaseController",
    "sap/ui/Device",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "../model/invitations"
  ],
  function (BaseController, Device, JSONModel, Filter, FilterOperator, MessageToast, MessageBox, invitations) {
    "use strict";

    return BaseController.extend("futebol.common.controller.AppController", {
      onInit: function () {
        var oComponent = this.getOwnerComponent();
        this.getView().addStyleClass(oComponent.getContentDensityClass());

        this._oAppView = new JSONModel({
          chrome: false, // cabeçalho e menu visíveis (falso nas rotas públicas)
          sideExpanded: !Device.system.phone, // no celular o menu começa recolhido
          selectedKey: "",
          unread: 0, // notificações não lidas (sino do app do jogador, #23)
          unreadText: "",
          todaysGame: "" // ID do jogo de hoje: mostra "Dia do jogo" no menu (#31)
        });
        this.setModel(this._oAppView, "appView");

        this.getRouter().attachRouteMatched(this._onRouteMatched, this);
        this.getRouter().attachBypassed(this._onBypassed, this);

        // Quem deixa o app aberto de um dia para o outro também vê o item aparecer.
        this._iGameDayTimer = setInterval(this._refreshGameDay.bind(this), 15 * 60000);

        // Sino (#23): só o app do jogador tem. Atualiza ao trocar de tela, a cada
        // minuto e quando a tela de notificações marca alguma como lida.
        if (this.byId("bellButton")) {
          oComponent.getEventBus().subscribe("futebol", "notificationsChanged", this._refreshUnread, this);
          this._iUnreadTimer = setInterval(this._refreshUnread.bind(this), 60000);
        }
      },

      onExit: function () {
        clearInterval(this._iUnreadTimer);
        clearInterval(this._iGameDayTimer);
      },

      /** Há jogo hoje para esta pessoa? O servidor decide, no fuso do grupo. */
      _refreshGameDay: function () {
        var oComponent = this.getOwnerComponent();
        var oModel = oComponent.getModel("player") || oComponent.getModel();
        if (!oModel || !this._oAppView.getProperty("/chrome")) {
          return;
        }
        this._iGameDayRead = Date.now();
        oModel.callFunction("/todaysGame", {
          method: "GET",
          groupId: "unread", // como o sino: fora do lote "changes" e das ações
          success: function (oData) {
            this._oAppView.setProperty("/todaysGame", (oData.todaysGame && oData.todaysGame.eventId) || "");
          }.bind(this),
          error: function () {
            // O menu fica como estava.
          }
        });
      },

      _refreshUnread: function () {
        if (!this.byId("bellButton") || !this._oAppView.getProperty("/chrome")) {
          return;
        }
        this.getModel().read("/MyNotifications/$count", {
          filters: [new Filter("isRead", FilterOperator.EQ, false)],
          groupId: "unread", // fora do lote "changes" e das ações
          success: function (vCount) {
            var iUnread = Number(vCount) || 0;
            this._oAppView.setProperty("/unread", iUnread);
            this._oAppView.setProperty("/unreadText", iUnread ? this.getText("notifications.bellUnread", [iUnread]) : "");
          }.bind(this),
          error: function () {
            // Sem rede ou sessão expirada: o sino fica como estava; o guard cuida do login.
          }
        });
      },

      onOpenNotifications: function () {
        this.navTo("notifications");
      },

      _onRouteMatched: function (oEvent) {
        var sRoute = oEvent.getParameter("name");
        // Sem menu nas telas públicas e na conta ainda sem grupo ("Criar grupo", #50).
        var bNoGroup = this.getModel("session").getProperty("/hasGroup") === false;
        this._oAppView.setProperty("/chrome", !this.getOwnerComponent().isPublicRoute(sRoute) && !bNoGroup);
        if (this._oAppView.getProperty("/chrome")) {
          this._offerInvitations();
        }
        this._refreshUnread();
        if (!this._iGameDayRead || Date.now() - this._iGameDayRead > 60000) {
          this._refreshGameDay();
        }
        // Votação e gols são as duas abas do mesmo item, "Pós-jogo" (#32).
        if (sRoute === "postGame") {
          sRoute = "voting";
        }
        // Rotas de detalhe (agenda/{id}) não estão no menu: fica marcado o item anterior.
        if (this._menuHasItem(sRoute)) {
          this._oAppView.setProperty("/selectedKey", sRoute);
        }
      },

      // Convite de outro grupo para esta conta (#51): pergunta uma vez por aba, na
      // primeira tela do app. "Depois" deixa o convite valendo até expirar.
      _offerInvitations: function () {
        if (this._bInvitationsChecked) {
          return;
        }
        this._bInvitationsChecked = true;
        invitations.load().then(
          function (aList) {
            var oInvitation = invitations.unseen(aList)[0];
            if (!oInvitation) {
              return;
            }
            invitations.markSeen([oInvitation]);
            var sJoin = this.getText("invitations.join");
            MessageBox.confirm(this.getText("invitations.offer", [oInvitation.groupName]), {
              title: this.getText("invitations.title"),
              actions: [sJoin, this.getText("invitations.later")],
              emphasizedAction: sJoin,
              onClose: function (sAction) {
                if (sAction === sJoin) {
                  invitations.join(oInvitation.ID).catch(this.showError.bind(this));
                }
              }.bind(this)
            });
          }.bind(this)
        );
      },

      _onBypassed: function () {
        this._oAppView.setProperty("/chrome", !!this.getModel("session").getProperty("/loggedIn"));
      },

      // Procura também nos subitens (ex.: Configurações → Chaves PIX, #21) e abre o grupo.
      _menuHasItem: function (sKey) {
        var oList = this.byId("sideNav").getItem();
        return !!oList && oList.getItems().some(function (oItem) {
          var bInGroup = oItem.getItems().some(function (oSub) {
            return oSub.getKey() === sKey;
          });
          if (bInGroup) {
            oItem.setExpanded(true);
          }
          return bInGroup || oItem.getKey() === sKey;
        });
      },

      onMenuSelect: function (oEvent) {
        var oItem = oEvent.getParameter("item");
        // Item que é só grupo (não selecionável) não tem rota.
        if (oItem.getSelectable && !oItem.getSelectable()) {
          return;
        }
        this.navTo(oItem.getKey(), oItem.getKey() === "gameDay" ? { eventId: this._oAppView.getProperty("/todaysGame") } : {});
        if (Device.system.phone) {
          this._oAppView.setProperty("/sideExpanded", false);
        }
      },

      onToggleSide: function () {
        this._oAppView.setProperty("/sideExpanded", !this._oAppView.getProperty("/sideExpanded"));
      },

      onOpenUserMenu: function (oEvent) {
        this.byId("userMenu").openBy(oEvent.getSource());
      },

      // Cada item do menu do avatar tem custom:action (ver App.view.xml).
      onUserMenuAction: function (oEvent) {
        var sAction = oEvent.getParameter("item").data("action");
        if (sAction === "logout") {
          this.getOwnerComponent().logout();
        } else if (sAction === "admin") {
          window.location.assign("/admin/");
        } else if (sAction === "player") {
          window.location.assign("/player/");
        } else if (sAction === "feedback") {
          this._openFeedback();
        } else if (sAction === "groups") {
          this._openGroups();
        } else {
          this.navTo(sAction);
        }
      },

      // ---------------------------------------------------------------- meus grupos (#52)

      _openGroups: function () {
        var oModel = this.getModel("groups");
        if (!oModel) {
          oModel = new JSONModel();
          this.setModel(oModel, "groups");
        }
        oModel.setData({ busy: true, groups: [], invitations: [] });
        this._pGroups = this._pGroups || this.loadFragment({ name: "futebol.common.view.GroupsDialog" });
        this._pGroups.then(function (oDialog) {
          oDialog.open();
        });
        Promise.all([
          fetch("/odata/v4/account/myGroups()", { credentials: "same-origin", headers: { Accept: "application/json" } }).then(function (oRes) {
            return oRes.ok ? oRes.json() : { value: [] };
          }),
          invitations.load()
        ]).then(function (aResults) {
          oModel.setData({ busy: false, groups: aResults[0].value || [], invitations: aResults[1] });
        });
      },

      onGroupsClose: function () {
        this.byId("groupsDialog").close();
      },

      // Trocar de grupo regrava o cookie; a página recarrega no início do app,
      // com a marca e os dados do outro grupo. No app do admin, quem não é admin
      // do outro grupo vai para a área do jogador (guard).
      onSwitchGroup: function (oEvent) {
        var sGroupId = oEvent.getSource().getBindingContext("groups").getProperty("ID");
        this.getModel("groups").setProperty("/busy", true);
        fetch("/odata/v4/account/switchGroup", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ groupId: sGroupId })
        }).then(
          function (oRes) {
            if (oRes.ok) {
              window.location.replace(window.location.pathname + "#/");
              window.location.reload();
              return;
            }
            this.getModel("groups").setProperty("/busy", false);
            return oRes.text().then(
              function (sText) {
                this.showError({ statusCode: oRes.status, responseText: sText });
              }.bind(this)
            );
          }.bind(this)
        );
      },

      onJoinInvitedGroup: function (oEvent) {
        var sId = oEvent.getSource().getBindingContext("groups").getProperty("ID");
        this.getModel("groups").setProperty("/busy", true);
        invitations.join(sId).catch(
          function (oError) {
            this.getModel("groups").setProperty("/busy", false);
            this.showError(oError);
          }.bind(this)
        );
      },

      // "Criar grupo" é tela do app do jogador.
      onCreateGroup: function () {
        this.byId("groupsDialog").close();
        if (this.getRouter().getRoute("createGroup")) {
          this.navTo("createGroup");
        } else {
          window.location.assign("/player/#/criar-grupo");
        }
      },

      // ---------------------------------------------------------------- retorno sobre o app (#38)

      _openFeedback: function () {
        this._oAppView.setProperty("/feedback", "");
        this._pFeedback = this._pFeedback || this.loadFragment({ name: "futebol.common.view.FeedbackDialog" });
        this._pFeedback.then(function (oDialog) {
          oDialog.open();
        });
      },

      onFeedbackSend: function () {
        // A rota ajuda a achar o problema: "#/agenda/..." sem o ID.
        var sScreen = window.location.hash.replace(/[0-9a-f-]{36}/gi, "…").slice(0, 100);
        this.callAction("sendFeedback", { text: this._oAppView.getProperty("/feedback").trim(), screen: sScreen }).then(
          function () {
            this.onFeedbackCancel();
            MessageToast.show(this.getText("feedback.sent"));
          }.bind(this),
          function () {} // o callAction já mostrou o erro; o texto continua no diálogo
        );
      },

      onFeedbackCancel: function () {
        this.byId("feedbackDialog").close();
      }
    });
  }
);
