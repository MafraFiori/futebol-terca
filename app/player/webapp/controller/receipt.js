// Comprovante (issue #19; seções 6.6 e 9.5): prepara o arquivo no navegador e
// envia para PUT /charges/:id/receipt (srv/lib/receipts.js).
//
// Foto de celular tem 3 a 6 MB; o banco gratuito é pequeno. A foto é redesenhada
// num canvas (lado maior até 1600 px) e salva em JPEG, baixando a qualidade e o
// tamanho até caber em ~200 KB. PDF vai como está, até 1 MB.
sap.ui.define([], function () {
  "use strict";

  var TARGET_BYTES = 200 * 1024;
  var MAX_BYTES = 1024 * 1024;
  // Tentativas em ordem: [lado maior, qualidade do JPEG].
  var STEPS = [[1600, 0.8], [1600, 0.65], [1280, 0.6], [1024, 0.55], [800, 0.5]];

  function error(sKey) {
    var oError = new Error(sKey);
    oError.i18nKey = sKey;
    return oError;
  }

  function loadImage(oFile) {
    return new Promise(function (resolve, reject) {
      var sUrl = URL.createObjectURL(oFile);
      var oImage = new Image();
      oImage.onload = function () {
        URL.revokeObjectURL(sUrl);
        resolve(oImage);
      };
      oImage.onerror = function () {
        URL.revokeObjectURL(sUrl);
        // Ex.: HEIC no Chrome. A câmera do iPhone já entrega JPEG pelo navegador.
        reject(error("receipt.unreadableImage"));
      };
      oImage.src = sUrl;
    });
  }

  function toJpeg(oImage, iMaxSide, fQuality) {
    var fScale = Math.min(1, iMaxSide / Math.max(oImage.naturalWidth, oImage.naturalHeight));
    var oCanvas = document.createElement("canvas");
    oCanvas.width = Math.round(oImage.naturalWidth * fScale);
    oCanvas.height = Math.round(oImage.naturalHeight * fScale);
    var oContext = oCanvas.getContext("2d");
    // Fundo branco: PNG transparente não vira preto no JPEG.
    oContext.fillStyle = "#fff";
    oContext.fillRect(0, 0, oCanvas.width, oCanvas.height);
    oContext.drawImage(oImage, 0, 0, oCanvas.width, oCanvas.height);
    return new Promise(function (resolve) {
      oCanvas.toBlob(resolve, "image/jpeg", fQuality);
    });
  }

  async function shrink(oFile) {
    var oImage = await loadImage(oFile);
    var oBlob = null;
    for (var i = 0; i < STEPS.length; i++) {
      oBlob = await toJpeg(oImage, STEPS[i][0], STEPS[i][1]);
      if (oBlob && oBlob.size <= TARGET_BYTES) {
        return oBlob;
      }
    }
    if (!oBlob || oBlob.size > MAX_BYTES) {
      throw error("receipt.tooBig");
    }
    return oBlob; // passou de 200 KB, mas cabe no limite do servidor
  }

  return {
    /** Arquivo pronto para enviar (Blob com o tipo certo), ou erro com i18nKey. */
    prepare: function (oFile) {
      var sType = (oFile.type || "").toLowerCase();
      if (sType === "application/pdf") {
        return oFile.size <= MAX_BYTES ? Promise.resolve(oFile) : Promise.reject(error("receipt.pdfTooBig"));
      }
      if (sType.indexOf("image/") === 0) {
        return shrink(oFile);
      }
      return Promise.reject(error("receipt.wrongType"));
    },

    /** PUT do arquivo. Rejeita com a mensagem do servidor. */
    upload: function (sChargeId, oBlob) {
      return fetch("/charges/" + encodeURIComponent(sChargeId) + "/receipt", {
        method: "PUT",
        headers: { "Content-Type": oBlob.type },
        body: oBlob,
        credentials: "same-origin"
      }).then(function (oResponse) {
        if (oResponse.ok) {
          return;
        }
        return oResponse
          .json()
          .catch(function () {
            return {};
          })
          .then(function (oBody) {
            throw new Error((oBody.error && oBody.error.message) || oResponse.statusText);
          });
      });
    },

    url: function (sChargeId) {
      return "/charges/" + encodeURIComponent(sChargeId) + "/receipt";
    }
  };
});
