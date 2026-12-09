// Formatadores usados nas views (issue #8). Nas views: formatter: '.formatter.initials'.
sap.ui.define([], function () {
  "use strict";

  return {
    /** "Rennan Schiavi" → "RS"; "Zé" → "Z". Para o Avatar sem foto. */
    initials: function (sName) {
      var aParts = String(sName || "").trim().split(/\s+/).filter(Boolean);
      if (!aParts.length) {
        return "";
      }
      var sFirst = aParts[0].charAt(0);
      var sLast = aParts.length > 1 ? aParts[aParts.length - 1].charAt(0) : "";
      return (sFirst + sLast).toUpperCase();
    }
  };
});
