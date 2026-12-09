// Tela provisória das rotas que ainda não foram feitas (issue #8). Cada issue
// de tela troca, no manifest, o target da sua rota por uma view de verdade.
sap.ui.define(["./BaseController", "sap/ui/model/json/JSONModel"], function (BaseController, JSONModel) {
  "use strict";

  return BaseController.extend("futebol.common.controller.Placeholder", {
    onInit: function () {
      var oViewModel = new JSONModel({ title: "" });
      this.setModel(oViewModel, "view");
      // A mesma view serve várias rotas: o título vem da rota que abriu esta instância.
      this.getRouter().attachRouteMatched(function (oEvent) {
        if (oEvent.getParameter("view") === this.getView()) {
          oViewModel.setProperty("/title", this.getText("route." + oEvent.getParameter("name")));
        }
      }, this);
    }
  });
});
