// Criar grupo (multi-grupo, #50; seção 11.5). Quem cria vira o admin, e o
// servidor já troca a sessão para o grupo novo; o fuso é o do aparelho.
sap.ui.define(
  ["futebol/common/controller/BaseController", "sap/ui/model/json/JSONModel", "sap/m/MessageToast"],
  function (BaseController, JSONModel, MessageToast) {
    "use strict";

    return BaseController.extend("futebol.player.controller.CreateGroup", {
      onInit: function () {
        this.getView().addStyleClass(this.getOwnerComponent().getContentDensityClass());
        this.setModel(new JSONModel(), "newGroup");
        this.getRouter().getRoute("createGroup").attachPatternMatched(this._onRouteMatched, this);
      },

      _onRouteMatched: function () {
        // Padrão do app: terça às 20h (o admin muda depois na Central de Configurações).
        this.getModel("newGroup").setData({ name: "", weekday: "2", time: "20:00" });
      },

      onCreate: function () {
        var oData = this.getModel("newGroup").getData();
        var sName = String(oData.name || "").trim();
        if (sName.length < 3) {
          MessageToast.show(this.getText("createGroup.nameRequired"));
          return;
        }
        this.accountAction("createGroup", {
          name: sName,
          defaultWeekday: Number(oData.weekday),
          defaultTime: oData.time || null,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || null
        }).then(function () {
          // Recarrega a página: sessão, marca e modelo de dados já no grupo novo.
          window.location.replace(window.location.pathname + "#/");
          window.location.reload();
        });
      },

      onLogout: function () {
        this.getOwnerComponent().logout();
      }
    });
  }
);
