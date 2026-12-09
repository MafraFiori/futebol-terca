// Extrai a mensagem de um erro do backend (issue #8). Função pura, testada no Jest.
sap.ui.define([], function () {
  "use strict";

  return {
    /**
     * @param {object} oError erro do ODataModel V2 (tem responseText) ou do fetch
     * @param {string} sFallback texto para quando não houver mensagem legível
     * @returns {string}
     */
    messageOf: function (oError, sFallback) {
      try {
        var oBody = JSON.parse(oError && oError.responseText);
        var vMessage = oBody.error && oBody.error.message;
        // V2: { error: { message: { value } } }; V4: { error: { message } }
        var sText = vMessage && typeof vMessage === "object" ? vMessage.value : vMessage;
        if (sText) {
          return sText;
        }
      } catch {
        // corpo não é JSON (HTML de proxy, rede caiu...): usa o texto padrão
      }
      return sFallback;
    }
  };
});
