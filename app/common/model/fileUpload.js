// Envio de foto ou PDF (issue #19; seções 6.6 e 9.5): prepara o arquivo no
// navegador e manda por PUT para a rota do servidor (srv/lib/receipts.js).
// Usado no comprovante do jogador (#19) e no anexo das despesas do caixa (#21).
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
  // Foto do perfil (#45): aparece pequena e em listas com muita gente.
  var AVATAR_STEPS = [[480, 0.8], [400, 0.7], [320, 0.6]];
  var AVATAR_BYTES = 40 * 1024;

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
        reject(error("upload.unreadableImage"));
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

  async function shrink(oFile, aSteps, iTarget) {
    var oImage = await loadImage(oFile);
    var oBlob = null;
    for (var i = 0; i < aSteps.length; i++) {
      oBlob = await toJpeg(oImage, aSteps[i][0], aSteps[i][1]);
      if (oBlob && oBlob.size <= iTarget) {
        return oBlob;
      }
    }
    if (!oBlob || oBlob.size > MAX_BYTES) {
      throw error("upload.tooBig");
    }
    return oBlob; // passou do alvo, mas cabe no limite do servidor
  }

  return {
    /** Arquivo pronto para enviar (Blob com o tipo certo), ou erro com i18nKey. */
    prepare: function (oFile) {
      var sType = (oFile.type || "").toLowerCase();
      if (sType === "application/pdf") {
        return oFile.size <= MAX_BYTES ? Promise.resolve(oFile) : Promise.reject(error("upload.pdfTooBig"));
      }
      if (sType.indexOf("image/") === 0) {
        return shrink(oFile, STEPS, TARGET_BYTES);
      }
      return Promise.reject(error("upload.wrongType"));
    },

    /** Foto do perfil: só imagem, bem menor que um comprovante. */
    prepareAvatar: function (oFile) {
      return (oFile.type || "").toLowerCase().indexOf("image/") === 0
        ? shrink(oFile, AVATAR_STEPS, AVATAR_BYTES)
        : Promise.reject(error("upload.imageOnly"));
    },

    /** PUT do arquivo no endereço. Rejeita com a mensagem do servidor. */
    put: function (sUrl, oBlob) {
      return fetch(sUrl, {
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
    }
  };
});
