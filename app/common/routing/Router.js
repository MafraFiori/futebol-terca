// Router com guard (issue #8). O guard roda no parse, que recebe cada mudança
// de hash ANTES de qualquer view ser criada. O attachBeforeRouteMatched só
// avisa e não consegue cancelar a rota: a tela protegida apareceria por um
// instante antes de ir para o login.
sap.ui.define(["sap/m/routing/Router"], function (MRouter) {
  "use strict";

  return MRouter.extend("futebol.common.routing.Router", {
    /**
     * @param {function(string|null, string): object} fnGuard recebe a rota e o
     *   hash e devolve uma decisão de futebol/common/routing/guard
     */
    setGuard: function (fnGuard) {
      this._fnGuard = fnGuard;
    },

    parse: function (sHash) {
      if (this._fnGuard) {
        var oInfo = this.getRouteInfoByHash(sHash);
        var oDecision = this._fnGuard(oInfo ? oInfo.name : null, sHash);
        if (oDecision.url) {
          window.location.replace(oDecision.url);
          return;
        }
        if (oDecision.route) {
          // replace: o "voltar" do navegador não cai de novo na rota barrada
          this.navTo(oDecision.route, {}, undefined, true);
          return;
        }
      }
      MRouter.prototype.parse.apply(this, arguments);
    }
  });
});
