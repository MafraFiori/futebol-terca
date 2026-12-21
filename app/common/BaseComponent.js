// Base dos componentes Jogador e Admin (issue #8; decisão D2.1 e seção 6.0).
// Cada app só declara o manifest; a lógica comum fica aqui:
//   - sessão (GET /auth/me) antes de iniciar o router, e o guard de rotas
//   - modelo OData V2 criado só com sessão (ver _createDataModel)
//   - tema claro/escuro seguindo o sistema e densidade cozy/compact
//   - horas sem segundos em todo o app
//
// Configuração lida do manifest, em sap.ui5/config:
//   publicRoutes: rotas abertas sem login; homeRoute: rota inicial;
//   requireAdmin: true no app do admin (quem não é admin vai para /player/).
sap.ui.define(
  [
    "sap/ui/core/UIComponent",
    "sap/ui/Device",
    "sap/ui/core/Theming",
    "sap/base/i18n/Formatting",
    "sap/ui/core/routing/HashChanger",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/odata/v2/ODataModel",
    "./model/session",
    "./model/branding",
    "./routing/guard"
  ],
  function (UIComponent, Device, Theming, Formatting, HashChanger, JSONModel, ODataModel, session, branding, guard) {
    "use strict";

    // Hash pedido antes do login, para voltar a ele depois (#9).
    var REDIRECT_KEY = "futebol.afterLogin";

    return UIComponent.extend("futebol.common.BaseComponent", {
      init: function () {
        // Hora sempre como 20:00. O padrão "medium" do pt-BR é HH:mm:ss, e é ele
        // que SmartField, SmartTable e filtros usam para Edm.Time e data+hora;
        // nenhum horário do grupo tem segundos. Antes do init, que já cria as views.
        Formatting.setTimePattern("medium", "HH:mm");
        UIComponent.prototype.init.apply(this, arguments);

        this.setModel(new JSONModel(Device).setDefaultBindingMode("OneWay"), "device");
        this.setModel(session.model, "session");
        this.setModel(branding.model, "branding");
        this.loadBranding();
        this._followSystemTheme();

        var oRouter = this.getRouter();
        oRouter.setGuard(this._guard.bind(this));

        // O router só começa depois de saber se há sessão; senão o guard
        // decidiria sem saber e mandaria todo mundo para o login.
        this._pSession = session.load().then(
          function (oData) {
            if (oData) {
              this._createDataModel();
            }
            oRouter.initialize();
          }.bind(this)
        );
      },

      /** Densidade: cozy (toque, dedos) no celular e tablet; compact no desktop. */
      getContentDensityClass: function () {
        return Device.support.touch ? "sapUiSizeCozy" : "sapUiSizeCompact";
      },

      /** Nome, cor e logo do grupo (#34). A tela de Configurações chama de novo ao salvar. */
      loadBranding: function () {
        return branding.load();
      },

      isPublicRoute: function (sRoute) {
        return (this._config("publicRoutes") || []).indexOf(sRoute) >= 0;
      },

      getHomeRoute: function () {
        return this._config("homeRoute") || "home";
      },

      /**
       * Chamado pelas telas de login, redefinir senha e convite (#9) quando o
       * servidor já gravou o cookie: carrega a sessão e volta para onde o
       * usuário queria ir antes do login.
       */
      startSession: function () {
        return session.load().then(
          function (oData) {
            if (!oData) {
              return;
            }
            this._createDataModel();
            // Sem sessão a marca era a do app; agora é a do grupo (#50).
            this.loadBranding();
            var sHash = window.sessionStorage.getItem(REDIRECT_KEY);
            window.sessionStorage.removeItem(REDIRECT_KEY);
            if (sHash) {
              HashChanger.getInstance().replaceHash(sHash);
            } else {
              this.getRouter().navTo(this.getHomeRoute(), {}, undefined, true);
            }
          }.bind(this)
        );
      },

      /** Sai e recarrega a página no login, sem nada do usuário anterior em memória. */
      logout: function () {
        return session.logout().then(function () {
          window.location.replace(window.location.pathname + "#/login");
          window.location.reload();
        });
      },

      _config: function (sPath) {
        return this.getManifestEntry("/sap.ui5/config/" + sPath);
      },

      _guard: function (sRoute, sHash) {
        var oDecision = guard.decide({
          routeName: sRoute,
          isPublic: this.isPublicRoute(sRoute),
          session: session.get(),
          requireAdmin: !!this._config("requireAdmin"),
          homeRoute: this.getHomeRoute(),
          noGroupRoute: this._config("noGroupRoute")
        });
        if (oDecision.remember && sHash) {
          window.sessionStorage.setItem(REDIRECT_KEY, sHash);
        }
        return oDecision;
      },

      // O modelo não fica em sap.ui5/models no manifest porque lá ele seria
      // criado junto com o componente e pediria o $metadata na hora; sem
      // sessão (tela de login) isso dá 401. O endereço vem do dataSource
      // "mainService" do manifest; as opções são as da seção 6.0.
      _createDataModel: function () {
        var oSession = session.get();
        // Jogador comum no app admin: o guard vai mandá-lo para /player/; criar o
        // modelo antes só renderia um 403 no $metadata do AdminService. Conta sem
        // grupo (#50) também não tem serviço do grupo: só "Criar grupo".
        if (this.getModel() || !oSession || oSession.hasGroup === false || (this._config("requireAdmin") && !oSession.isAdmin)) {
          return;
        }
        this.setModel(this._newDataModel("mainService"));
        // App do admin (#31): o Dia do jogo é a tela do jogador e usa o PlayerService.
        if (this.getManifestEntry("/sap.app/dataSources/playerService")) {
          this.setModel(this._newDataModel("playerService"), "player");
        }
      },

      _newDataModel: function (sSource) {
        var oModel = new ODataModel(this.getManifestEntry("/sap.app/dataSources/" + sSource + "/uri"), {
          defaultBindingMode: "TwoWay",
          useBatch: true
        });
        oModel.setDeferredGroups(oModel.getDeferredGroups().concat(["changes"]));
        oModel.attachMetadataFailed(this._onRequestFailed, this);
        oModel.attachRequestFailed(this._onRequestFailed, this);
        return oModel;
      },

      // Sessão expirou (7 dias sem uso) ou foi derrubada: recarrega a página,
      // e o guard leva ao login guardando onde o usuário estava.
      _onRequestFailed: function (oEvent) {
        var oResponse = oEvent.getParameter("response") || oEvent.getParameters();
        if (Number(oResponse.statusCode) === 401 && session.get()) {
          session.set(null);
          window.location.reload();
        }
      },

      _followSystemTheme: function () {
        if (!window.matchMedia) {
          return;
        }
        window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function (oEvent) {
          Theming.setTheme(oEvent.matches ? "sap_horizon_dark" : "sap_horizon");
        });
      }
    });
  }
);
