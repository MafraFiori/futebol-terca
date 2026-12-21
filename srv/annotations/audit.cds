// Anotações da auditoria (issue #44; seção 7): colunas e filtros da tela do admin.
using { AdminService } from '../admin-service';

annotate AdminService.AuditEntries with @(
    UI.HeaderInfo         : { TypeName: 'Registro', TypeNamePlural: 'Registros' },
    // O período (createdAt) é um DateRangeSelection da própria tela: o padrão do
    // SmartFilterBar para data e hora pediria também a hora.
    UI.SelectionFields    : [ action, authorName ],
    UI.LineItem           : [
        { Value: createdAt },
        { Value: authorName },
        { Value: action },
        { Value: recordName },
    ],
    UI.PresentationVariant: { SortOrder: [ { Property: createdAt, Descending: true } ] },
) {
    ID          @UI.Hidden  @UI.HiddenFilter;
    createdBy   @UI.Hidden  @UI.HiddenFilter;
    entityName  @UI.Hidden  @UI.HiddenFilter;
    entityKey   @UI.Hidden  @UI.HiddenFilter;
    action_text @UI.Hidden  @UI.HiddenFilter;
    detailsText @UI.Hidden  @UI.HiddenFilter;
    createdAt   @title: 'Quando'  @UI.HiddenFilter;
    recordName  @title: 'Registro'  @UI.HiddenFilter;
    authorName  @title: 'Quem'  @Common: {
        ValueListWithFixedValues,
        ValueList: { CollectionPath: 'AuditAuthors', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: authorName, ValueListProperty: 'authorName' },
        ]},
    };
    action      @title: 'Ação'  @Common: {
        Text: action_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'AuditActions' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: action, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
};

annotate AdminService.AuditEntries with @(
    Capabilities.SortRestrictions  : { NonSortableProperties: [ recordName, detailsText, action_text ] },
    Capabilities.FilterRestrictions: { NonFilterableProperties: [ recordName, detailsText, action_text ] },
);
annotate AdminService.AuditAuthors with { authorName @title: 'Quem'; };
