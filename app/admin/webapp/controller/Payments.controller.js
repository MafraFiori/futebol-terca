// Pagamentos (issue #20): abas por situação, ações em lote na seleção
// (aprovar, rejeitar com motivo, cancelar), cobrança avulsa e geração das
// mensalidades do mês. O diálogo de motivo e as ações em lote ficam em
// ./paymentActions, usados também pelo detalhe.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter",
    "sap/m/MessageBox",
    "sap/ui/core/format/NumberFormat",
    "futebol/common/model/errors",
    "./paymentActions"
  ],
  function (BaseController, JSONModel, Filter, FilterOperator, Sorter, MessageBox, NumberFormat, errors, paymentActions) {
    "use strict";

    var MONEY = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    /** Hoje (meia-noite UTC), para comparar com Edm.DateTime de data pura. */
    function today() {
      var oNow = new Date();
      return new Date(Date.UTC(oNow.getFullYear(), oNow.getMonth(), oNow.getDate()));
    }

    function anyStatus(aStatus) {
      return new Filter({
        filters: aStatus.map(function (s) {
          return new Filter("status", FilterOperator.EQ, s);
        }),
        and: false
      });
    }

    // Filtro de cada aba. Vencidos: ainda em aberto com vencimento antes de hoje.
    var TABS = {
      review: function () {
        return anyStatus(["REPORTED"]);
      },
      open: function () {
        return anyStatus(["PENDING", "REJECTED"]);
      },
      overdue: function () {
        return new Filter({ filters: [anyStatus(["PENDING", "REJECTED"]), new Filter("dueDate", FilterOperator.LT, today())], and: true });
      },
      paid: function () {
        return anyStatus(["APPROVED"]);
      }
    };

    // Aba pedida na URL (#24: o painel abre "#/pagamentos?aba=aguardando").
    var TAB_OF_QUERY = { aguardando: "review", abertas: "open", vencidas: "overdue", pagas: "paid" };

    return BaseController.extend("futebol.admin.controller.Payments", {
      onInit: function () {
        this._oViewModel = new JSONModel({ tab: "review", selected: 0, counts: {} });
        this.setModel(this._oViewModel, "paymentsView");
        paymentActions.init(this);
        // Voltou do detalhe (aprovou, rejeitou): lista e contadores mudam.
        this.getRouter().getRoute("payments").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function (oEvent) {
        var oQuery = oEvent.getParameter("arguments")["?query"];
        var sTab = oQuery && TAB_OF_QUERY[oQuery.aba];
        if (sTab) {
          this._oViewModel.setProperty("/tab", sTab);
        }
        this._reload();
      },

      onTabSelect: function () {
        this._rebind();
      },

      onBeforeRebind: function (oEvent) {
        var oParams = oEvent.getParameter("bindingParams");
        var sTab = this._oViewModel.getProperty("/tab");
        oParams.filters.push(TABS[sTab]());
        if (!oParams.sorter || !oParams.sorter.length) {
          // Aguardando: quem informou primeiro, primeiro. Aprovados: mais recentes.
          oParams.sorter =
            sTab === "review" ? [new Sorter("reportedAt", false)] : sTab === "paid" ? [new Sorter("approvedAt", true)] : [new Sorter("dueDate", false)];
        }
      },

      onUpdateFinished: function (oEvent) {
        var oTable = oEvent.getSource();
        oTable.getItems().forEach(function (oItem) {
          oItem.setType("Navigation");
        });
        this._oViewModel.setProperty("/selected", oTable.getSelectedItems().length);
      },

      onSelectionChange: function (oEvent) {
        this._oViewModel.setProperty("/selected", oEvent.getSource().getSelectedItems().length);
      },

      onItemPress: function (oEvent) {
        this.navTo("paymentDetail", { chargeId: oEvent.getParameter("listItem").getBindingContext().getProperty("ID") });
      },

      onApprove: function () {
        paymentActions.approve(this, this._selected()).then(this._reload.bind(this));
      },

      onReject: function () {
        paymentActions.reject(this, this._selected()).then(this._reload.bind(this));
      },

      onCancel: function () {
        paymentActions.cancel(this, this._selected()).then(this._reload.bind(this));
      },

      // Handlers do diálogo de motivo (fragment compartilhado com o detalhe).
      onReasonChange: function () {
        paymentActions.onReasonChange(this);
      },
      onReasonConfirm: function () {
        paymentActions.onReasonConfirm(this);
      },
      onReasonCancel: function (oPromise) {
        paymentActions.onReasonCancel(this, oPromise);
      },
      onReasonClosed: function () {
        paymentActions.onReasonClosed(this);
      },

      // ---------------------------------------------------------------- cobrança avulsa

      onNewCharge: function () {
        this._oNewContext = this.getModel().createEntry("/Charges", {
          groupId: "changes",
          properties: { chargeType: "OTHER" }
        });
        if (!this._pNewDialog) {
          this._pNewDialog = this.loadFragment({ name: "futebol.admin.view.NewChargeDialog" });
        }
        this._pNewDialog.then(
          function (oDialog) {
            oDialog.setBindingContext(this._oNewContext);
            oDialog.open();
          }.bind(this)
        );
      },

      onSaveNew: function () {
        var oDialog = this.byId("newChargeDialog");
        this.byId("newChargeForm")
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
                  oDialog.setBusy(false);
                  var sError = errors.batchMessage(oData, this.getText("error.generic"));
                  if (sError) {
                    MessageBox.error(sError);
                    return;
                  }
                  var sId = this._oNewContext.getProperty("ID");
                  this._oNewContext = null;
                  oDialog.close();
                  this.navTo("paymentDetail", { chargeId: sId });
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
        this.byId("newChargeDialog").close();
        if (oPromise && typeof oPromise.resolve === "function") {
          oPromise.resolve();
        }
      },

      onNewDialogClosed: function () {
        if (this._oNewContext) {
          this.getModel().resetChanges([this._oNewContext.getPath()], false, true);
          this._oNewContext = null;
        }
      },

      // ---------------------------------------------------------------- mensalidades do mês

      onGenerate: function () {
        var oNow = new Date();
        var sMonth = oNow.getFullYear() + "-" + String(oNow.getMonth() + 1).padStart(2, "0");
        var oModel = new JSONModel({ month: sMonth, hint: "" });
        this.setModel(oModel, "generate");
        this.getModel().read("/Settings(1)", {
          urlParameters: { $select: "ID,monthlyFee,dueDay" },
          success: function (oSettings) {
            oModel.setProperty(
              "/hint",
              Number(oSettings.monthlyFee) > 0
                ? this.getText("payments.generateHint", [MONEY.format(Number(oSettings.monthlyFee)), oSettings.dueDay])
                : this.getText("payments.generateNoFee")
            );
          }.bind(this)
        });
        if (!this._pGenerate) {
          this._pGenerate = this.loadFragment({ name: "futebol.admin.view.GenerateFeesDialog" });
        }
        this._pGenerate.then(function (oDialog) {
          oDialog.open();
        });
      },

      onGenerateConfirm: function () {
        var sMonth = this.getModel("generate").getProperty("/month");
        var oDialog = this.byId("generateDialog");
        this.callAction("generateMonthlyFees", { referenceMonth: sMonth }).then(
          function (oResult) {
            oDialog.close();
            MessageBox.success(this.getText("payments.generated", [oResult.created, oResult.skipped, sMonth.slice(5) + "/" + sMonth.slice(0, 4)]));
            this._oViewModel.setProperty("/tab", "open");
            this._reload();
          }.bind(this),
          function () {
            // callAction já mostrou o erro (ex.: valor da mensalidade não definido).
          }
        );
      },

      onGenerateCancel: function (oPromise) {
        this.byId("generateDialog").close();
        if (oPromise && typeof oPromise.resolve === "function") {
          oPromise.resolve();
        }
      },

      // ---------------------------------------------------------------- apoio

      _selected: function () {
        return this.byId("tblPayments")
          .getSelectedItems()
          .map(function (oItem) {
            return oItem.getBindingContext().getObject();
          });
      },

      _reload: function () {
        this._loadCounts();
        this._rebind();
      },

      _rebind: function () {
        var oTable = this.byId("stPayments");
        if (oTable.isInitialised && oTable.isInitialised()) {
          oTable.getTable().removeSelections(true);
          this._oViewModel.setProperty("/selected", 0);
          oTable.rebindTable();
        }
      },

      _loadCounts: function () {
        var oModel = this.getModel();
        oModel.metadataLoaded().then(
          function () {
            Object.keys(TABS).forEach(
              function (sTab) {
                oModel.read("/Charges/$count", {
                  filters: [TABS[sTab]()],
                  success: function (iCount) {
                    this._oViewModel.setProperty("/counts/" + sTab, String(iCount));
                  }.bind(this)
                });
              }.bind(this)
            );
          }.bind(this)
        );
      }
    });
  }
);
