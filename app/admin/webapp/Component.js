// App do Administrador (issue #8). A lógica comum (sessão, guard, modelo) está em
// futebol/common/BaseComponent; aqui só o manifest.
sap.ui.define(["futebol/common/BaseComponent"], function (BaseComponent) {
  "use strict";

  return BaseComponent.extend("futebol.admin.Component", {
    metadata: {
      manifest: "json",
      interfaces: ["sap.ui.core.IAsyncContentCreation"]
    }
  });
});
