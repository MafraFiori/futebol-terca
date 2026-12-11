// Anotações das chaves PIX e do caixa no app admin (issue #21; seções 3.5, 4.1
// e 7.1): colunas, formulários, filtros e o gráfico de entradas x saídas.
using { AdminService } from '../admin-service';

// ---------- Chaves PIX ----------
annotate AdminService.PixKeys with @(
    UI.HeaderInfo         : { TypeName: 'Chave PIX', TypeNamePlural: 'Chaves PIX', Title: { Value: description } },
    UI.LineItem           : [
        { Value: description },
        { Value: keyType },
        { Value: keyValue },
        { Value: receiverName },
        { Value: city },
        { Value: active },
    ],
    UI.PresentationVariant: { SortOrder: [ { Property: description } ] },
    UI.FieldGroup #Chave  : { Data: [
        { Value: description }, { Value: keyType }, { Value: keyValue },
        { Value: receiverName }, { Value: city }, { Value: active },
    ]},
) {
    keyType      @title: 'Tipo'  @Common: {
        Text           : keyType_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'PixKeyTypes' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: keyType, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    keyValue     @title: 'Chave';
    receiverName @title: 'Nome de quem recebe'  @Common.QuickInfo: 'Como aparece no app do banco (até 25 letras)';
    city         @title: 'Cidade'  @Common.QuickInfo: 'Cidade de quem recebe (até 15 letras)';
    active       @title: 'Ativa';
    keyType_text @UI.Hidden  @UI.HiddenFilter;
};

// ---------- Despesas ----------
annotate AdminService.Expenses with @(
    UI.HeaderInfo         : { TypeName: 'Despesa', TypeNamePlural: 'Despesas', Title: { Value: description } },
    UI.LineItem           : [
        { Value: expenseDate },
        { Value: description },
        { Value: category },
        { Value: event_ID },
        { Value: amount },
        { Value: hasAttachment },
    ],
    UI.PresentationVariant: { SortOrder: [ { Property: expenseDate, Descending: true } ] },
    UI.FieldGroup #Despesa: { Data: [
        { Value: expenseDate }, { Value: description }, { Value: category }, { Value: amount }, { Value: event_ID },
    ]},
) {
    ID                 @UI.Hidden;
    expenseDate        @title: 'Data';
    description        @title: 'Descrição';
    category           @title: 'Categoria'  @Common: {
        Text           : category_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'ExpenseCategories' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: category, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    amount             @title: 'Valor'  @Measures.ISOCurrency: 'BRL';
    event              @title: 'Evento'  @Common: {
        Text           : eventTitle,
        TextArrangement: #TextOnly,
        ValueList      : { CollectionPath: 'Events', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: event_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'title' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'eventDate' },
        ]},
    };
    eventTitle         @title: 'Evento'  @UI.HiddenFilter;
    cashMonth          @title: 'Mês'  @readonly;
    attachmentMimeType @UI.Hidden  @UI.HiddenFilter  @readonly;
    category_text      @UI.Hidden  @UI.HiddenFilter;
    hasAttachment      @title: 'Anexo'  @UI.HiddenFilter;
};

// ---------- Entradas x saídas ----------
// Agregável (V2: sap:semantics="aggregate"): o SmartChart pede só mês e totais
// e o banco soma (o adapter V2 traduz para $apply).
annotate AdminService.CashflowEntries with @(
    Aggregation.ApplySupported: {
        Transformations       : [ 'aggregate', 'groupby', 'filter' ],
        PropertyRestrictions  : true,
        GroupableProperties   : [ cashMonth, event_ID, kind ],
        AggregatableProperties: [ { Property: income }, { Property: expense }, { Property: net } ],
    },
    UI.SelectionFields        : [ event_ID, cashMonth ],
    UI.Chart                  : {
        Title              : 'Entradas x saídas por mês',
        ChartType          : #Column,
        Dimensions         : [ cashMonth ],
        Measures           : [ income, expense ],
        DimensionAttributes: [ { Dimension: cashMonth, Role: #Category } ],
        MeasureAttributes  : [
            { Measure: income, Role: #Axis1 },
            { Measure: expense, Role: #Axis1 },
        ],
    },
    UI.PresentationVariant    : { SortOrder: [ { Property: cashMonth } ], Visualizations: [ '@UI.Chart' ] },
) {
    ID          @UI.Hidden  @UI.HiddenFilter;
    cashMonth   @title: 'Mês'  @Analytics.Dimension;
    kind        @title: 'Tipo'  @Analytics.Dimension  @UI.HiddenFilter;
    description @title: 'Descrição'  @UI.HiddenFilter;
    income      @title: 'Entradas'  @Analytics.Measure  @Aggregation.default: #SUM  @Measures.ISOCurrency: 'BRL'  @UI.HiddenFilter;
    expense     @title: 'Saídas'  @Analytics.Measure  @Aggregation.default: #SUM  @Measures.ISOCurrency: 'BRL'  @UI.HiddenFilter;
    net         @title: 'Saldo'  @Analytics.Measure  @Aggregation.default: #SUM  @Measures.ISOCurrency: 'BRL'  @UI.HiddenFilter;
    // event_ID vem de event.ID na view e herdaria as anotações de Events.ID
    // (oculto, rótulo "ID"): aqui ele vira o filtro e a dimensão "Evento".
    event_ID    @title: 'Evento'  @UI.Hidden: false  @Analytics.Dimension  @Common: {
        Text           : eventTitle,
        TextArrangement: #TextOnly,
        ValueList      : { CollectionPath: 'Events', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: event_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'title' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'eventDate' },
        ]},
    };
    eventTitle  @title: 'Evento'  @UI.HiddenFilter;
};

annotate AdminService.Balance with @(
    UI.FieldGroup #Saldo: { Data: [ { Value: income }, { Value: expense }, { Value: balance } ] },
) {
    ID      @UI.Hidden;
    income  @title: 'Arrecadado'  @Measures.ISOCurrency: 'BRL';
    expense @title: 'Despesas'  @Measures.ISOCurrency: 'BRL';
    balance @title: 'Saldo do caixa'  @Measures.ISOCurrency: 'BRL';
};

annotate AdminService.Charges with {
    cashMonth @title: 'Mês do caixa'  @UI.HiddenFilter  @readonly;
};
