// Identidade do grupo (issue #34): nome, cor de destaque e logo, vindos de
// GET /branding. A cor entra por variáveis CSS que o theme.css usa.
sap.ui.define(["sap/ui/model/json/JSONModel"], function (JSONModel) {
  "use strict";

  var oModel = new JSONModel({ groupName: "", logoUrl: "" });
  var iVersion = 0;

  /** "#1B8A3A" escurecido: 0.85 = 15% mais escuro. */
  function darken(sColor, fFactor) {
    return (
      "#" +
      [1, 3, 5]
        .map(function (i) {
          return Math.round(parseInt(sColor.substr(i, 2), 16) * fFactor)
            .toString(16)
            .padStart(2, "0");
        })
        .join("")
    );
  }

  /** Texto legível sobre a cor: preto em cor clara, branco em cor escura. */
  function textOn(sColor) {
    var aLinear = [1, 3, 5].map(function (i) {
      var f = parseInt(sColor.substr(i, 2), 16) / 255;
      return f <= 0.03928 ? f / 12.92 : Math.pow((f + 0.055) / 1.055, 2.4);
    });
    var fLuminance = 0.2126 * aLinear[0] + 0.7152 * aLinear[1] + 0.0722 * aLinear[2];
    return fLuminance > 0.35 ? "#000000" : "#FFFFFF";
  }

  return {
    model: oModel,
    darken: darken,
    textOn: textOn,

    load: function () {
      return fetch("/branding", { headers: { Accept: "application/json" } })
        .then(function (oResponse) {
          return oResponse.ok ? oResponse.json() : null;
        })
        .catch(function () {
          return null;
        })
        .then(function (oData) {
          if (!oData) {
            return; // fica a identidade padrão do app
          }
          oModel.setData({ groupName: oData.groupName || "", logoUrl: oData.hasLogo ? "/branding/logo?v=" + iVersion++ : "" });
          if (/^#[0-9A-Fa-f]{6}$/.test(oData.accentColor || "")) {
            var oStyle = document.documentElement.style;
            oStyle.setProperty("--ftAccent", oData.accentColor);
            oStyle.setProperty("--ftAccentHover", darken(oData.accentColor, 0.85));
            oStyle.setProperty("--ftAccentActive", darken(oData.accentColor, 0.7));
            oStyle.setProperty("--ftAccentText", textOn(oData.accentColor));
          }
        });
    }
  };
});
