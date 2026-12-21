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
    },

    /**
     * UI.Criticality do backend → ValueState do ObjectStatus (#12):
     * 1 vermelho, 2 amarelo, 3 verde; o resto fica neutro.
     */
    criticalityState: function (iCriticality) {
      return { 1: "Error", 2: "Warning", 3: "Success" }[Number(iCriticality)] || "None";
    },

    /** Mostra o atalho para os gols (#32)? Jogo publicado, do dia dele em diante. */
    hasGoals: function (sCategory, sStatus, oDate) {
      var oNow = new Date();
      var bPublished = sStatus === "OPEN" || sStatus === "CLOSED" || sStatus === "COMPLETED";
      return sCategory === "MATCH" && bPublished && !!oDate && oDate.getTime() <= Date.UTC(oNow.getFullYear(), oNow.getMonth(), oNow.getDate());
    },

    /** Endereço da capa do evento (#25; rota /events/:id/cover). */
    coverUrl: function (sEventId) {
      return sEventId ? "/events/" + encodeURIComponent(sEventId) + "/cover" : "";
    }
  };
});
