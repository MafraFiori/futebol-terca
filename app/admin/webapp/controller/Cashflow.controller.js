// Caixa do grupo (issue #21): saldo, gráfico de entradas x saídas, despesas
// (nova, edição na própria tabela, exclusão) e anexo (nota ou recibo).
// O anexo vai pela rota PUT /expenses/:id/attachment (srv/lib/cashflow.js),
// reduzido no navegador como o comprovante (futebol/common/model/fileUpload).
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Lib",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "sap/ui/core/format/NumberFormat",
    "futebol/common/model/errors",
    "futebol/common/model/fileUpload"
  ],
  function (BaseController, JSONModel, Lib, MessageBox, MessageToast, NumberFormat, errors, fileUpload) {
    "use strict";

    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    function attachmentUrl(sExpenseId) {
      return "/expenses/" + encodeURIComponent(sExpenseId) + "/attachment";
    }

    return BaseController.extend("futebol.admin.controller.Cashflow", {
      onInit: function () {
        this._oViewModel = new JSONModel({ editing: false, selected: 0, selectedHasAttachment: false, filtered: "", chartReady: false });
        this.setModel(this._oViewModel, "cashflowView");
        this.getRouter().getRoute("cashflow").attachPatternMatched(this._onMatched, this);
        this._loadChart();
      },

      _onMatched: function () {
        var oModel = this.getModel();
        oModel.metadataLoaded().then(
          function () {
            this.byId("balanceForm").bindElement("/Balance(1)");
            this._refreshFigures();
          }.bind(this)
        );
      },

      // sap.viz e sap.chart são pesadas: só carregam quando o Caixa abre.
      _loadChart: function () {
        Lib.load({ name: "sap.viz" })
          .then(function () {
            return Lib.load({ name: "sap.chart" });
          })
          .then(
            function () {
              return this.loadFragment({ name: "futebol.admin.view.CashflowChart" });
            }.bind(this)
          )
          .then(
            function (oChart) {
              this.byId("chartBox").addItem(oChart);
              this._oViewModel.setProperty("/chartReady", true);
            }.bind(this)
          )
          .catch(
            function (oError) {
              this._oViewModel.setProperty("/chartReady", true);
              this.showError(oError);
            }.bind(this)
          );
      },

      // ---------------------------------------------------------------- saldo e filtro

      moneyText: function (vAmount) {
        return vAmount === null || vAmount === undefined ? "" : "R$ " + MONEY.format(Number(vAmount) || 0);
      },

      onSearch: function () {
        this._refreshFiltered();
      },

      /** Saldo, gráfico e o resumo do filtro, depois de qualquer mudança. */
      _refreshFigures: function () {
        var oBinding = this.byId("balanceForm").getElementBinding();
        if (oBinding) {
          oBinding.refresh(true);
        }
        var oChart = this.byId("scCashflow");
        if (oChart && oChart.isInitialised && oChart.isInitialised()) {
          oChart.rebindChart();
        }
        this._refreshFiltered();
      },

      // Com filtro (ex.: um churrasco), mostra entradas, saídas e saldo só dele:
      // o adapter V2 soma no banco ($apply), como no gráfico.
      _refreshFiltered: function () {
        var oFilterBar = this.byId("sfbCashflow");
        var aFilters = oFilterBar && oFilterBar.isInitialised && oFilterBar.isInitialised() ? oFilterBar.getFilters() : [];
        if (!aFilters.length) {
          this._oViewModel.setProperty("/filtered", "");
          return;
        }
        this.getModel().read("/CashflowEntries", {
          filters: aFilters,
          urlParameters: { $select: "income,expense,net" },
          success: function (oData) {
            var oTotal = (oData.results && oData.results[0]) || {};
            this._oViewModel.setProperty(
              "/filtered",
              this.getText("cashflow.filtered", [MONEY.format(Number(oTotal.income) || 0), MONEY.format(Number(oTotal.expense) || 0), MONEY.format(Number(oTotal.net) || 0)])
            );
          }.bind(this)
        });
      },

      // ---------------------------------------------------------------- seleção

      onSelectionChange: function () {
        var aSelected = this._selected();
        this._oViewModel.setProperty("/selected", aSelected.length);
        this._oViewModel.setProperty("/selectedHasAttachment", aSelected.length === 1 && !!aSelected[0].getProperty("hasAttachment"));
      },

      _selected: function () {
        return this.byId("tblExpenses")
          .getSelectedItems()
          .map(function (oItem) {
            return oItem.getBindingContext();
          });
      },

      _reloadTable: function () {
        var oTable = this.byId("tblExpenses");
        oTable.removeSelections(true);
        this.onSelectionChange();
        this.byId("stExpenses").rebindTable();
        this._refreshFigures();
      },

      // ---------------------------------------------------------------- edição na tabela

      onEdit: function () {
        this.byId("tblExpenses").removeSelections(true);
        this.onSelectionChange();
        this._oViewModel.setProperty("/editing", true);
      },

      onSave: function () {
        var oModel = this.getModel();
        if (!oModel.hasPendingChanges()) {
          this._oViewModel.setProperty("/editing", false);
          return;
        }
        this.byId("stExpenses").setBusy(true);
        oModel.submitChanges({
          groupId: "changes",
          success: function (oData) {
            this.byId("stExpenses").setBusy(false);
            var sError = errors.batchMessage(oData, this.getText("error.generic"));
            if (sError) {
              MessageBox.error(sError); // continua editando para corrigir
              return;
            }
            this._oViewModel.setProperty("/editing", false);
            MessageToast.show(this.getText("cashflow.saved"));
            this._reloadTable();
          }.bind(this),
          error: function (oError) {
            this.byId("stExpenses").setBusy(false);
            this.showError(oError);
          }.bind(this)
        });
      },

      onCancelEdit: function () {
        this.getModel().resetChanges(undefined, true);
        this._oViewModel.setProperty("/editing", false);
      },

      // ---------------------------------------------------------------- excluir

      onDelete: function () {
        var aContexts = this._selected();
        if (!aContexts.length) {
          return;
        }
        var sDelete = this.getText("cashflow.delete");
        MessageBox.warning(this.getText("cashflow.deleteConfirm", [aContexts.length]), {
          actions: [sDelete, MessageBox.Action.CANCEL],
          emphasizedAction: sDelete,
          onClose: function (sAction) {
            if (sAction !== sDelete) {
              return;
            }
            var oModel = this.getModel();
            // Um changeset por linha: uma falha não impede as outras.
            aContexts.forEach(function (oContext, i) {
              oModel.remove(oContext.getPath(), { groupId: "changes", changeSetId: "delete" + i });
            });
            oModel.submitChanges({
              groupId: "changes",
              success: function (oData) {
                var sError = errors.batchMessage(oData, this.getText("error.generic"));
                if (sError) {
                  MessageBox.error(sError);
                } else {
                  MessageToast.show(this.getText("cashflow.deleted"));
                }
                this._reloadTable();
              }.bind(this),
              error: this.showError.bind(this)
            });
          }.bind(this)
        });
      },

      // ---------------------------------------------------------------- anexo

      onViewAttachment: function () {
        var oContext = this._selected()[0];
        if (oContext) {
          window.open(attachmentUrl(oContext.getProperty("ID")), "_blank", "noopener");
        }
      },

      onAttachChosen: function (oEvent) {
        var oFile = (oEvent.getParameter("files") || [])[0];
        var oContext = this._selected()[0];
        oEvent.getSource().clear();
        if (!oFile || !oContext) {
          return;
        }
        var oTable = this.byId("stExpenses");
        oTable.setBusy(true);
        this._upload(oContext.getProperty("ID"), oFile)
          .then(
            function () {
              MessageToast.show(this.getText("cashflow.attached"));
              this._reloadTable();
            }.bind(this)
          )
          .catch(this._uploadError.bind(this))
          .finally(function () {
            oTable.setBusy(false);
          });
      },

      onWrongType: function () {
        MessageBox.error(this.getText("upload.wrongType"));
      },

      _upload: function (sExpenseId, oFile) {
        return fileUpload.prepare(oFile).then(function (oBlob) {
          return fileUpload.put(attachmentUrl(sExpenseId), oBlob);
        });
      },

      _uploadError: function (oError) {
        MessageBox.error(oError.i18nKey ? this.getText(oError.i18nKey) : oError.message);
      },

      // ---------------------------------------------------------------- nova despesa

      onNewExpense: function () {
        var oNow = new Date();
        this._oNewFile = null;
        this._oNewContext = this.getModel().createEntry("/Expenses", {
          groupId: "changes",
          properties: {
            category: "COURT",
            // Edm.DateTime de data pura: meia-noite UTC do dia de hoje.
            expenseDate: new Date(Date.UTC(oNow.getFullYear(), oNow.getMonth(), oNow.getDate()))
          }
        });
        if (!this._pNewDialog) {
          this._pNewDialog = this.loadFragment({ name: "futebol.admin.view.NewExpenseDialog" });
        }
        this._pNewDialog.then(
          function (oDialog) {
            this.byId("newExpenseFile").clear();
            oDialog.setBindingContext(this._oNewContext);
            oDialog.open();
          }.bind(this)
        );
      },

      onNewFileChosen: function (oEvent) {
        this._oNewFile = (oEvent.getParameter("files") || [])[0] || null;
      },

      onSaveNew: function () {
        var oDialog = this.byId("newExpenseDialog");
        this.byId("newExpenseForm")
          .check()
          .then(
            function (aErrors) {
              if (aErrors.length) {
                return;
              }
              oDialog.setBusy(true);
              this.getModel().submitChanges({
                groupId: "changes",
                success: function (oData) {
                  var sError = errors.batchMessage(oData, this.getText("error.generic"));
                  if (sError) {
                    oDialog.setBusy(false);
                    MessageBox.error(sError);
                    return;
                  }
                  var sId = this._oNewContext.getProperty("ID");
                  var oFile = this._oNewFile;
                  this._oNewContext = null;
                  var pUpload = oFile
                    ? this._upload(sId, oFile).catch(
                        function (oError) {
                          MessageBox.error(this.getText("cashflow.attachFailed", [oError.i18nKey ? this.getText(oError.i18nKey) : oError.message]));
                        }.bind(this)
                      )
                    : Promise.resolve();
                  pUpload.then(
                    function () {
                      oDialog.setBusy(false);
                      oDialog.close();
                      this._reloadTable();
                    }.bind(this)
                  );
                }.bind(this),
                error: function (oError) {
                  oDialog.setBusy(false);
                  this.showError(oError);
                }.bind(this)
              });
            }.bind(this)
          );
      },

      onCancelNew: function (oPromise) {
        this.byId("newExpenseDialog").close();
        if (oPromise && typeof oPromise.resolve === "function") {
          oPromise.resolve();
        }
      },

      onNewDialogClosed: function () {
        if (this._oNewContext) {
          this.getModel().resetChanges([this._oNewContext.getPath()], false, true);
          this._oNewContext = null;
        }
      }
    });
  }
);
