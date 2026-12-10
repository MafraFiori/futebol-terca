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
    },

    /**
     * Erro dentro da resposta de um $batch do V2 (#12). O submitChanges chama o
     * success mesmo quando a alteração falhou; o erro vem em __batchResponses.
     * @param {object} oData o que o success do submitChanges recebeu
     * @param {string} sFallback texto para quando não houver mensagem legível
     * @returns {string|null} a mensagem do primeiro erro, ou null se deu tudo certo
     */
    batchMessage: function (oData, sFallback) {
      var aResponses = (oData && oData.__batchResponses) || [];
      for (var i = 0; i < aResponses.length; i++) {
        var oResponse = aResponses[i].response;
        if (oResponse && Number(oResponse.statusCode) >= 400) {
          return this.messageOf({ responseText: oResponse.body }, sFallback);
        }
      }
      return null;
    }
  };
});
