// Tipos de evento (issue #25): lista, novo tipo, edição no mesmo diálogo (campos
// e faixas de preço padrão) e exclusão. As regras (cor, ícone, categoria fixa
// depois de usada, tipo em uso, último jogo ativo) ficam no servidor
// (srv/lib/event-types.js); aqui só se mostra o erro que ele devolver.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "futebol/common/model/errors"
  ],
  function (BaseController, JSONModel, MessageBox, MessageToast, errors) {
    "use strict";

    /** Faixas para comparar e gravar: só o que o admin edita. */
    function clean(aPrices) {
      return aPrices.map(function (p, i) {
        return {
          description: (p.description || "").trim(),
          amount: Number(p.amount) || 0,
          forGuest: !!p.forGuest,
          sortOrder: i + 1
        };
      });
    }

    return BaseController.extend("futebol.admin.controller.EventTypes", {
      onInit: function () {
        this._oViewModel = new JSONModel({ selected: false, dialogTitle: "", isNew: false, prices: [] });
        this.setModel(this._oViewModel, "eventTypesView");
      },

      onUpdateFinished: function (oEvent) {
        oEvent
          .getSource()
          .getItems()
          .forEach(function (oItem) {
            oItem.setType("Active");
          });
        this._oViewModel.setProperty("/selected", !!oEvent.getSource().getSelectedItem());
      },

      onSelectionChange: function (oEvent) {
        this._oViewModel.setProperty("/selected", !!oEvent.getSource().getSelectedItem());
      },

      onNew: function () {
        // O ID vai junto: as faixas de preço do tipo novo apontam para ele no mesmo $batch.
        var oContext = this.getModel().createEntry("/EventTypes", {
          groupId: "changes",
          properties: {
            ID: crypto.randomUUID(),
            category: "SOCIAL",
            icon: "sap-icon://appointment",
            color: "#0A6ED1",
            defaultChargeMode: "PER_PERSON",
            allowGuests: true,
            active: true
          }
        });
        this._open(oContext, this.getText("eventTypes.new"), true, []);
      },

      onItemPress: function (oEvent) {
        var oContext = oEvent.getParameter("listItem").getBindingContext();
        var oView = this.getView();
        oView.setBusy(true);
        this.getModel().read(oContext.getPath() + "/defaultPrices", {
          groupId: "actions",
          urlParameters: { $orderby: "sortOrder" },
          success: function (oData) {
            oView.setBusy(false);
            this._open(oContext, this.getText("eventTypes.edit"), false, oData.results);
          }.bind(this),
          error: function (oError) {
            oView.setBusy(false);
            this.showError(oError);
          }.bind(this)
        });
      },

      _open: function (oContext, sTitle, bNew, aPrices) {
        this._oContext = oContext;
        this._bNew = bNew;
        this._aOldPrices = aPrices;
        this._oViewModel.setData(
          {
            dialogTitle: sTitle,
            isNew: bNew,
            prices: aPrices.map(function (p) {
              return { description: p.description, amount: Number(p.amount), forGuest: !!p.forGuest };
            })
          },
          true
        );
        if (!this._pDialog) {
          this._pDialog = this.loadFragment({ name: "futebol.admin.view.EventTypeDialog" });
        }
        this._pDialog.then(function (oDialog) {
          oDialog.setBindingContext(oContext);
          oDialog.open();
        });
      },

      onAddPrice: function () {
        var aPrices = this._oViewModel.getProperty("/prices").concat([{ description: "", amount: 0, forGuest: false }]);
        this._oViewModel.setProperty("/prices", aPrices);
      },

      onRemovePrice: function (oEvent) {
        var sPath = oEvent.getSource().getBindingContext("eventTypesView").getPath();
        var iIndex = Number(sPath.split("/").pop());
        var aPrices = this._oViewModel.getProperty("/prices").slice();
        aPrices.splice(iIndex, 1);
        this._oViewModel.setProperty("/prices", aPrices);
      },

      onSave: function () {
        var oDialog = this.byId("eventTypeDialog");
        var oModel = this.getModel();
        var aPrices = clean(this._oViewModel.getProperty("/prices"));
        if (
          aPrices.some(function (p) {
            return !p.description;
          })
        ) {
          MessageBox.error(this.getText("prices.missingName"));
          return;
        }
        this.byId("eventTypeForm")
          .check()
          .then(
            function (aErrors) {
              if (aErrors.length) {
                return;
              }
              var bPricesChanged = JSON.stringify(aPrices) !== JSON.stringify(clean(this._aOldPrices));
              if (!oModel.hasPendingChanges() && !bPricesChanged) {
                oDialog.close();
                return;
              }
              if (bPricesChanged) {
                this._queuePrices(aPrices);
              }
              oDialog.setBusy(true);
              oModel.submitChanges({
                groupId: "changes",
                success: function (oData) {
                  oDialog.setBusy(false);
                  var sError = errors.batchMessage(oData, this.getText("error.generic"));
                  if (sError) {
                    // O servidor desfez o $batch inteiro: as faixas antigas continuam
                    // lá, e as novas voltam a ser enfileiradas no próximo Salvar.
                    this._undoQueuedPrices();
                    MessageBox.error(sError);
                    return;
                  }
                  this._oContext = null; // salvo: o afterClose não desfaz nada
                  this._oQueued = null;
                  oDialog.close();
                  MessageToast.show(this.getText("eventTypes.saved"));
                  this._refresh();
                }.bind(this),
                error: function (oError) {
                  oDialog.setBusy(false);
                  this._undoQueuedPrices();
                  this.showError(oError);
                }.bind(this)
              });
            }.bind(this)
          );
      },

      _undoQueuedPrices: function () {
        if (!this._oQueued) {
          return;
        }
        this.getModel().resetChanges(this._oQueued.paths, false, true);
        this._aOldPrices = this._oQueued.oldPrices;
        this._oQueued = null;
      },

      /**
       * Troca as faixas: apaga as antigas e cria as da tela, no mesmo $batch do
       * tipo (grupo "changes"). Ninguém aponta para a faixa do tipo: o evento
       * guarda uma cópia, então trocar os IDs não perde nada.
       */
      _queuePrices: function (aPrices) {
        var oModel = this.getModel();
        var sTypeId = this._oContext.getProperty("ID");
        this._oQueued = { oldPrices: this._aOldPrices, paths: [] };
        (this._aOldPrices || []).forEach(function (p) {
          oModel.remove(oModel.createKey("/EventTypePrices", { ID: p.ID }), { groupId: "changes" });
        });
        this._aOldPrices = [];
        var aPaths = this._oQueued.paths;
        aPrices.forEach(function (p) {
          var oCreated = oModel.createEntry("/EventTypePrices", {
            groupId: "changes",
            properties: {
              eventType_ID: sTypeId,
              description: p.description,
              amount: p.amount.toFixed(2),
              forGuest: p.forGuest,
              sortOrder: p.sortOrder
            }
          });
          aPaths.push(oCreated.getPath());
        });
      },

      onCancelDialog: function (oPromise) {
        this.byId("eventTypeDialog").close();
        if (oPromise && typeof oPromise.resolve === "function") {
          oPromise.resolve();
        }
      },

      // Fechou sem salvar: desfaz o tipo novo, o que foi digitado e as faixas na fila.
      onDialogClosed: function () {
        if (this._oContext) {
          this.getModel().resetChanges(undefined, false, true);
          this._oContext = null;
        }
      },

      onDelete: function () {
        var oItem = this.byId("tblEventTypes").getSelectedItem();
        if (!oItem) {
          return;
        }
        var oContext = oItem.getBindingContext();
        var sDelete = this.getText("eventTypes.delete");
        MessageBox.warning(this.getText("eventTypes.deleteConfirm", [oContext.getProperty("name")]), {
          actions: [sDelete, MessageBox.Action.CANCEL],
          emphasizedAction: sDelete,
          onClose: function (sAction) {
            if (sAction !== sDelete) {
              return;
            }
            this.getModel().remove(oContext.getPath(), {
              groupId: "actions",
              success: function () {
                MessageToast.show(this.getText("eventTypes.deleted"));
                this._refresh();
              }.bind(this),
              error: this.showError.bind(this)
            });
          }.bind(this)
        });
      },

      _refresh: function () {
        var oTable = this.byId("tblEventTypes");
        oTable.removeSelections(true);
        this._oViewModel.setProperty("/selected", false);
        this.byId("stEventTypes").rebindTable();
      }
    });
  }
);
