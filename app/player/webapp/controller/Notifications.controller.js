// Notificações do jogador (issue #23): lista de MyNotifications, marcar como
// lida (selecionadas ou todas) e abrir o link do aviso. Depois de marcar, avisa
// o AppController (evento notificationsChanged) para o sino recontar.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "sap/ui/core/routing/HashChanger"
  ],
  function (BaseController, JSONModel, MessageToast, MessageBox, HashChanger) {
    "use strict";

    return BaseController.extend("futebol.player.controller.Notifications", {
      onInit: function () {
        this._oViewModel = new JSONModel({ hasSelection: false });
        this.setModel(this._oViewModel, "notificationsView");
        // Chegou um aviso novo enquanto estava em outra tela: lista atualizada ao voltar.
        this.getRouter().getRoute("notifications").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function () {
        if (this._bShown) {
          this._reload();
        }
        this._bShown = true;
      },

      _reload: function () {
        this.byId("tblNotifications").removeSelections(true);
        this._oViewModel.setProperty("/hasSelection", false);
        this.byId("stNotifications").rebindTable();
      },

      _changed: function () {
        this.getOwnerComponent().getEventBus().publish("futebol", "notificationsChanged");
        this._reload();
      },

      onDataReceived: function () {
        this.getOwnerComponent().getEventBus().publish("futebol", "notificationsChanged");
      },

      // Linha clicável e não lida em destaque (a borda colorida do Horizon).
      onUpdateFinished: function (oEvent) {
        oEvent
          .getSource()
          .getItems()
          .forEach(function (oItem) {
            var oContext = oItem.getBindingContext();
            oItem.setType(oContext && oContext.getProperty("link") ? "Navigation" : "Active");
            oItem.setHighlight(oContext && !oContext.getProperty("isRead") ? "Information" : "None");
            oItem.setHighlightText(oContext && !oContext.getProperty("isRead") ? this.getText("notifications.unread") : "");
          }, this);
      },

      onSelectionChange: function (oEvent) {
        this._oViewModel.setProperty("/hasSelection", oEvent.getSource().getSelectedItems().length > 0);
      },

      /** Marca como lida (se ainda não estava) e abre o link do aviso. */
      onItemPress: function (oEvent) {
        var oContext = oEvent.getParameter("listItem").getBindingContext();
        var sLink = oContext.getProperty("link");
        var pRead = oContext.getProperty("isRead")
          ? Promise.resolve()
          : this.callAction("MyNotifications_markAsRead", { ID: oContext.getProperty("ID") }).then(
              this._changed.bind(this),
              function () {} // o callAction já mostrou o erro; abre o link mesmo assim
            );
        pRead.then(function () {
          if (!sLink) {
            return;
          }
          if (sLink.indexOf("#") === 0) {
            // Rota deste app ("#/agenda/<id>"): navega sem recarregar.
            HashChanger.getInstance().setHash(sLink.replace(/^#\/?/, ""));
          } else if (sLink.indexOf("/") === 0) {
            // Outro app do mesmo servidor (ex.: /admin/#/pagamentos/<id> para o admin).
            window.location.assign(sLink);
          }
        });
      },

      onMarkRead: function () {
        var aIds = this.byId("tblNotifications")
          .getSelectedContexts()
          .filter(function (oContext) {
            return !oContext.getProperty("isRead");
          })
          .map(function (oContext) {
            return { ID: oContext.getProperty("ID") };
          });
        if (!aIds.length) {
          this._reload();
          return;
        }
        this.callActionEach("MyNotifications_markAsRead", aIds).then(
          function (oResult) {
            if (oResult.failed.length) {
              MessageBox.error(oResult.failed[0].message);
            } else {
              MessageToast.show(this.getText("notifications.markedRead", [oResult.ok.length]));
            }
            this._changed();
          }.bind(this)
        );
      },

      onMarkAll: function () {
        this.callAction("markAllAsRead").then(
          function (vCount) {
            MessageToast.show(this.getText("notifications.markedAll", [Number(vCount) || 0]));
            this._changed();
          }.bind(this),
          function () {}
        );
      }
    });
  }
);
