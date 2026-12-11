// Endereço que não corresponde a nenhuma rota (issue #8).
sap.ui.define(["./BaseController"], function (BaseController) {
  "use strict";

  return BaseController.extend("futebol.common.controller.NotFound", {
    onGoHome: function () {
      this.navTo(this.getOwnerComponent().getHomeRoute(), {}, true);
    }
  });
});
