// Carregado ANTES do sap-ui-core.js (index.html dos dois apps), issue #8.
// Escolhe o tema Horizon claro ou escuro conforme o sistema (seção 6.0.1) e onde
// os smart controls guardam as personalizações (variantes de tabela e filtro).
// Fica num arquivo, e não num <script> dentro do HTML, porque a política de
// segurança (CSP do helmet) não deixa rodar script embutido na página.
(function () {
  "use strict";
  var dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  window["sap-ui-config"] = Object.assign(window["sap-ui-config"] || {}, {
    theme: dark ? "sap_horizon_dark" : "sap_horizon",
    // Sem servidor ABAP (LRep) para guardar as variantes das SmartTables e
    // SmartFilterBars: ficam no localStorage do navegador de cada usuário.
    flexibilityServices: '[{"connector": "LocalStorageConnector"}]'
  });
})();
