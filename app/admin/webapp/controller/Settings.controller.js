// Configurações (issue #34): monta uma seção por @UI.FieldGroup do Settings, com
// SmartForm, e edita tudo junto no grupo adiado "changes". Parâmetro novo aparece
// aqui sozinho, desde que esteja num grupo da anotação.
sap.ui.define(
  [
    "futebol/common/controller/BaseController",
    "futebol/common/model/errors",
    "futebol/common/model/fileUpload",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Messaging",
    "sap/ui/core/Item",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "sap/m/Button",
    "sap/m/Link",
    "sap/m/Select",
    "sap/m/Switch",
    "sap/m/VBox",
    "sap/uxap/ObjectPageSection",
    "sap/uxap/ObjectPageSubSection",
    "sap/ui/comp/smartform/SmartForm",
    "sap/ui/comp/smartform/Group",
    "sap/ui/comp/smartform/GroupElement",
    "sap/ui/comp/smartform/ColumnLayout",
    "sap/ui/comp/smartfield/SmartField"
  ],
  function (
    BaseController, errors, fileUpload, JSONModel, Messaging, Item, MessageBox, MessageToast, Button, Link, Select, Switch, VBox,
    ObjectPageSection, ObjectPageSubSection, SmartForm, Group, GroupElement, ColumnLayout, SmartField
  ) {
    "use strict";

    var FIELD_GROUP = "com.sap.vocabularies.UI.v1.FieldGroup#";

    // Campo que só faz sentido com outro ligado: aparece só nesse caso.
    var VISIBLE = {
      weeksAhead: "{= !!${autoSchedule} }",
      autoPublish: "{= !!${autoSchedule} }",
      barbecueWithGame: "{= !!${autoSchedule} }",
      maxGuestsPerPlayer: "{= !!${guestsInGames} || !!${guestsInBarbecue} }",
      guestsOnlyAfterDeadline: "{= !!${guestsInGames} }",
      guestGameFee: "{= !!${guestsInGames} }",
      guestBarbecueFee: "{= !!${guestsInBarbecue} }",
      chargeHost: "{= !!${guestsInGames} || !!${guestsInBarbecue} }",
      monthlyFeeGenerationDay: "{= !!${autoGenerateMonthlyFees} }",
      remindDaysBefore: "{= !!${dueReminders} }",
      remindEveryDaysAfter: "{= !!${dueReminders} }",
      blockGraceDays: "{= !!${blockDelinquent} }",
      blockMinAmount: "{= !!${blockDelinquent} }",
      blockBarbecue: "{= !!${blockDelinquent} }",
      blockVoting: "{= !!${blockDelinquent} }",
      lateFeeType: "{= !!${lateFee} }",
      lateFeeAmount: "{= !!${lateFee} }",
      withdrawWithoutAbsenceHours: "{= !!${trackAbsences} }",
      absenceFee: "{= !!${trackAbsences} }",
      absenceFeeAmount: "{= !!${trackAbsences} && !!${absenceFee} }",
      suspendForAbsences: "{= !!${trackAbsences} }",
      absencesToSuspend: "{= !!${trackAbsences} && !!${suspendForAbsences} }",
      suspensionGames: "{= !!${trackAbsences} && !!${suspendForAbsences} }",
      openVotingHoursAfter: "{= !!${votingEnabled} }",
      anonymousVotes: "{= !!${votingEnabled} }",
      mvpEnabled: "{= !!${votingEnabled} }",
      lastNGames: "{= ${ratingMethod} === 'LAST_N' }",
      checkinMinBefore: "{= !!${selfCheckin} }",
      checkinMinAfter: "{= !!${selfCheckin} }",
      fixedTeamCount: "{= !${autoTeamCount} }",
      pairMemoryGames: "{= !!${avoidRepeatPairs} }",
      whoRecordsGoals: "{= !!${statsEnabled} }",
      goalValidation: "{= !!${statsEnabled} }",
      disputeHours: "{= !!${statsEnabled} }",
      maxGoalsPerGame: "{= !!${statsEnabled} }",
      trackOwnGoals: "{= !!${statsEnabled} }",
      trackMatches: "{= !!${statsEnabled} }"
    };

    // Código que o banco guarda, mas que ninguém deve precisar digitar.
    var CHOICES = {
      defaultWeekday: ["1", "2", "3", "4", "5", "6", "7"],
      rankingTiebreaker: ["FEWER_GAMES,MORE_ASSISTS", "FEWER_GAMES", "MORE_ASSISTS", "MORE_GOALS", "MORE_MVP", "MORE_GAMES", ""]
    };

    // Tabelas do grupo que têm tela própria.
    var LINKS = { EventTypes: "eventTypes", Finance: "pixKeys", Notifications: "notificationSettings" };

    return BaseController.extend("futebol.admin.controller.Settings", {
      onInit: function () {
        this._oViewModel = new JSONModel({ editable: false, constraint: {} });
        this.setModel(this._oViewModel, "settingsView");
        this.setModel(Messaging.getMessageModel(), "message");
        Messaging.registerObject(this.getView(), true);
        this._aForms = [];
        this.getRouter().getRoute("settings").attachPatternMatched(this._onMatched, this);
      },

      _onMatched: function () {
        var oModel = this.getModel();
        this._discard();
        oModel
          .getMetaModel()
          .loaded()
          .then(
            function () {
              return this._build();
            }.bind(this)
          )
          .then(
            function () {
              this.getView().bindElement({ path: oModel.createKey("/Settings", { ID: 1 }) });
              this._refresh();
            }.bind(this)
          );
      },

      // ---------- Montagem ----------

      _build: function () {
        if (this._bBuilt) {
          return Promise.resolve();
        }
        this._bBuilt = true;
        var oMeta = this.getModel().getMetaModel();
        this._oType = oMeta.getODataEntityType(oMeta.getODataEntitySet("Settings").entityType);
        var oPage = this.byId("page");
        var iIndex = 0;
        Object.keys(this._oType).forEach(
          function (sKey) {
            if (sKey.indexOf(FIELD_GROUP) === 0) {
              oPage.insertSection(this._section(sKey.slice(FIELD_GROUP.length), this._oType[sKey]), iIndex++);
            }
          }.bind(this)
        );
        return this.loadFragment({ name: "futebol.admin.view.DrawConstraints" }).then(
          function (oTable) {
            this.byId("boxGameDay").addItem(oTable);
          }.bind(this)
        );
      },

      _section: function (sGroup, oGroup) {
        var oForm = new SmartForm(this.createId("form" + sGroup), {
          editable: "{settingsView>/editable}",
          validationMode: "Async",
          layout: new ColumnLayout({ columnsM: 2, columnsL: 2, columnsXL: 3 }),
          groups: [
            new Group({
              groupElements: oGroup.Data.map(
                function (oField) {
                  return this._element(oField.Value.Path);
                }.bind(this)
              )
            })
          ]
        });
        this._aForms.push(oForm);
        var aContent = [oForm];
        if (LINKS[sGroup]) {
          aContent.push(
            new Link({
              text: "{i18n>settings.link." + sGroup + "}",
              press: this.navTo.bind(this, LINKS[sGroup], {}, false)
            }).addStyleClass("sapUiSmallMarginTop")
          );
        }
        return new ObjectPageSection({
          title: oGroup.Label.String,
          titleUppercase: false,
          subSections: [
            new ObjectPageSubSection({
              blocks: [new VBox(this.createId("box" + sGroup), { items: aContent })],
              actions: [
                new Button(this.createId("btnRestore" + sGroup), {
                  text: "{i18n>settings.restore}",
                  type: "Transparent",
                  visible: "{= !${settingsView>/editable} }",
                  press: this._onRestore.bind(this, sGroup, oGroup.Label.String)
                })
              ]
            })
          ]
        });
      },

      /** Um campo do formulário: switch, lista fechada ou SmartField. */
      _element: function (sName) {
        var oProperty = this._oType.property.find(function (p) {
          return p.name === sName;
        });
        var sId = this.createId("field-" + sName);
        var oControl;
        var sLabel = oProperty["sap:label"] || (oProperty["com.sap.vocabularies.Common.v1.Label"] || {}).String;
        if (oProperty.type === "Edm.Boolean") {
          oControl = new Switch(sId, {
            state: "{" + sName + "}",
            enabled: "{settingsView>/editable}",
            customTextOn: " ",
            customTextOff: " "
          });
        } else if (CHOICES[sName]) {
          oControl = this._select(sId, sName);
        } else {
          oControl = new SmartField(sId, { value: "{" + sName + "}" });
        }
        if (VISIBLE[sName]) {
          oControl.applySettings({ visible: VISIBLE[sName] });
        }
        // O SmartField já traz o rótulo da anotação.
        return new GroupElement(oControl.isA("sap.ui.comp.smartfield.SmartField") ? { elements: [oControl] } : { label: sLabel, elements: [oControl] });
      },

      _select: function (sId, sName) {
        var bNumber = sName === "defaultWeekday";
        return new Select(sId, {
          width: "100%",
          editable: "{settingsView>/editable}",
          forceSelection: false,
          selectedKey: { path: sName, mode: "OneWay", formatter: function (vValue) { return vValue === null || vValue === undefined ? "" : String(vValue); } },
          items: CHOICES[sName].map(function (sKey) {
            return new Item({ key: sKey, text: "{i18n>settings." + sName + "." + (sKey || "NONE") + "}" });
          }),
          change: function (oEvent) {
            var sKey = oEvent.getParameter("selectedItem").getKey();
            var oSelect = oEvent.getSource();
            oSelect.getModel().setProperty(sName, bNumber ? Number(sKey) : sKey, oSelect.getBindingContext());
          }
        });
      },

      // ---------- Editar, salvar, restaurar ----------

      onEdit: function () {
        Messaging.removeAllMessages();
        this._oViewModel.setProperty("/editable", true);
      },

      onSave: function () {
        var oModel = this.getModel();
        Promise.all(
          this._aForms.map(function (oForm) {
            return oForm.check();
          })
        ).then(
          function (aResults) {
            var aInvalid = aResults.flat();
            if (aInvalid.length) {
              MessageBox.error(this.getText("settings.invalid"));
              return;
            }
            if (!oModel.hasPendingChanges()) {
              this._oViewModel.setProperty("/editable", false);
              return;
            }
            this._setBusy(true);
            oModel.submitChanges({
              groupId: "changes",
              success: function (oData) {
                this._setBusy(false);
                var sError = errors.batchMessage(oData, this.getText("error.generic"));
                if (sError) {
                  MessageBox.error(sError);
                  return;
                }
                this._oViewModel.setProperty("/editable", false);
                MessageToast.show(this.getText("settings.saved"));
                this._refresh();
              }.bind(this),
              error: function (oError) {
                this._setBusy(false);
                this.showError(oError);
              }.bind(this)
            });
          }.bind(this)
        );
      },

      onCancel: function () {
        this._discard();
      },

      _onRestore: function (sGroup, sTitle) {
        var sRestore = this.getText("settings.restore");
        MessageBox.confirm(this.getText("settings.restoreConfirm", [sTitle]), {
          title: sRestore,
          actions: [sRestore, MessageBox.Action.CANCEL],
          emphasizedAction: sRestore,
          onClose: function (sAction) {
            if (sAction !== sRestore) {
              return;
            }
            this.callAction("restoreDefaults", { groupName: sGroup }).then(
              function (iChanged) {
                MessageToast.show(this.getText(Number(iChanged) ? "settings.restored" : "settings.restoredNone", [sTitle]));
                this._refresh();
              }.bind(this),
              function () {}
            );
          }.bind(this)
        });
      },

      // ---------- Logo ----------

      onLogoChange: function (oEvent) {
        var oFile = oEvent.getParameter("files") && oEvent.getParameter("files")[0];
        oEvent.getSource().clear();
        if (!oFile) {
          return;
        }
        this._logo(
          fileUpload.prepare(oFile).then(function (oBlob) {
            return fileUpload.put("/branding/logo", oBlob);
          })
        );
      },

      onLogoWrongType: function () {
        MessageBox.error(this.getText("settings.logoWrongType"));
      },

      onRemoveLogo: function () {
        this._logo(
          fetch("/branding/logo", { method: "DELETE", credentials: "same-origin" }).then(
            function (oResponse) {
              if (!oResponse.ok) {
                throw new Error(this.getText("error.generic"));
              }
            }.bind(this)
          )
        );
      },

      _logo: function (oPromise) {
        this._setBusy(true);
        oPromise
          .then(
            function () {
              MessageToast.show(this.getText("settings.saved"));
              this._refresh();
            }.bind(this)
          )
          .catch(
            function (oError) {
              MessageBox.error(oError.i18nKey ? this.getText(oError.i18nKey) : oError.message);
            }.bind(this)
          )
          .finally(this._setBusy.bind(this, false));
      },

      // ---------- Restrições do sorteio ----------

      onAddConstraint: function () {
        this._oViewModel.setProperty("/constraint", { a: "", b: "", type: "APART" });
        if (!this._pConstraint) {
          this._pConstraint = this.loadFragment({ name: "futebol.admin.view.DrawConstraintDialog" });
        }
        this._pConstraint.then(function (oDialog) {
          oDialog.open();
        });
      },

      onSaveConstraint: function () {
        var oData = this._oViewModel.getProperty("/constraint");
        this.getModel().create(
          "/DrawConstraints",
          { playerA_ID: oData.a, playerB_ID: oData.b, constraintType: oData.type },
          {
            groupId: "actions",
            success: function () {
              this.byId("constraintDialog").close();
              MessageToast.show(this.getText("settings.constraintSaved"));
            }.bind(this),
            error: this.showError.bind(this)
          }
        );
      },

      onCancelConstraint: function () {
        this.byId("constraintDialog").close();
      },

      onToggleConstraint: function (oEvent) {
        var oSwitch = oEvent.getSource();
        this.getModel().update(
          oSwitch.getBindingContext().getPath(),
          { active: oEvent.getParameter("state") },
          {
            groupId: "actions",
            error: function (oError) {
              oSwitch.setState(!oSwitch.getState());
              this.showError(oError);
            }.bind(this)
          }
        );
      },

      onDeleteConstraint: function (oEvent) {
        this.getModel().remove(oEvent.getSource().getBindingContext().getPath(), {
          groupId: "actions",
          success: function () {
            MessageToast.show(this.getText("settings.constraintDeleted"));
          }.bind(this),
          error: this.showError.bind(this)
        });
      },

      // ---------- Auxiliares ----------

      /** Relê os valores, o histórico e a identidade (nome, cor, logo) do app. */
      _refresh: function () {
        this.getView().getElementBinding().refresh(true);
        this.byId("tblHistory").getBinding("items").refresh(true);
        this.getOwnerComponent().loadBranding();
      },

      _discard: function () {
        var oModel = this.getModel();
        if (oModel && oModel.hasPendingChanges()) {
          oModel.resetChanges();
        }
        Messaging.removeAllMessages();
        this._oViewModel.setProperty("/editable", false);
      },

      _setBusy: function (bBusy) {
        this.byId("page").setBusy(bBusy);
      }
    });
  }
);
