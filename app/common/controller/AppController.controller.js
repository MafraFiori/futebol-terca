// Controller do App.view.xml dos dois apps (issue #8): ToolPage, menu lateral
// e menu do avatar. O menu e o cabeçalho somem nas rotas públicas (login...).
sap.ui.define(
  ["./BaseController", "sap/ui/Device", "sap/ui/model/json/JSONModel"],
  function (BaseController, Device, JSONModel) {
    "use strict";

    return BaseController.extend("futebol.common.controller.AppController", {
      onInit: function () {
        var oComponent = this.getOwnerComponent();
        this.getView().addStyleClass(oComponent.getContentDensityClass());

        this._oAppView = new JSONModel({
          chrome: false, // cabeçalho e menu visíveis (falso nas rotas públicas)
          sideExpanded: !Device.system.phone, // no celular o menu começa recolhido
          selectedKey: ""
        });
        this.setModel(this._oAppView, "appView");

        this.getRouter().attachRouteMatched(this._onRouteMatched, this);
        this.getRouter().attachBypassed(this._onBypassed, this);
      },

      _onRouteMatched: function (oEvent) {
        var sRoute = oEvent.getParameter("name");
        this._oAppView.setProperty("/chrome", !this.getOwnerComponent().isPublicRoute(sRoute));
        // Rotas de detalhe (agenda/{id}) não estão no menu: fica marcado o item anterior.
        if (this._menuHasItem(sRoute)) {
          this._oAppView.setProperty("/selectedKey", sRoute);
        }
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
        this.navTo(oItem.getKey());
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
        } else {
          this.navTo(sAction);
        }
      }
    });
  }
);
