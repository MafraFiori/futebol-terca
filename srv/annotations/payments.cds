// Anotações dos pagamentos no app admin (issue #20; seções 7.1 e 7.2): filtros,
// colunas, formulário do detalhe e do diálogo de cobrança avulsa.
using { AdminService } from '../admin-service';

annotate AdminService.Charges with @(
    UI.HeaderInfo      : {
        TypeName      : 'Cobrança',
        TypeNamePlural: 'Cobranças',
        Title         : { Value: description },
        Description   : { Value: playerName },
    },
    UI.SelectionFields : [ player_ID, chargeType, referenceMonth, dueDate ],
    Capabilities.FilterRestrictions.FilterExpressionRestrictions: [
        { Property: dueDate, AllowedExpressions: 'SingleRange' },
    ],
    UI.LineItem        : [
        { Value: playerName },
        { Value: description },
        { Value: chargeType },
        { Value: dueDate },
        { Value: amount },
        { Value: status, Criticality: statusCriticality },
        { Value: reportedAt },
    ],
    UI.PresentationVariant: { SortOrder: [ { Property: dueDate } ] },
    UI.FieldGroup #Dados: { Data: [
        { Value: playerName }, { Value: description }, { Value: chargeType }, { Value: referenceMonth },
        { Value: eventTitle }, { Value: dueDate }, { Value: amount }, { Value: status },
        { Value: rejectionReason },
    ]},
    UI.FieldGroup #Pagamento: { Data: [
        { Value: reportedAt }, { Value: approvedByName }, { Value: approvedAt },
        { Value: pixKeyDescription }, { Value: txid },
    ]},
) {
    ID                @UI.Hidden;
    player            @title: 'Jogador'  @Common: {
        Text           : playerName,
        TextArrangement: #TextOnly,
        ValueList      : { CollectionPath: 'Players', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: player_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'fullName' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'nickname' },
        ]},
    };
    playerName        @title: 'Jogador'  @UI.HiddenFilter;
    playerNickname    @title: 'Apelido'  @UI.HiddenFilter;
    chargeType        @title: 'Tipo'  @Common: {
        Text           : chargeType_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'ChargeTypes' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: chargeType, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    referenceMonth    @title: 'Competência';
    event             @title: 'Evento'  @UI.Hidden;
    eventTitle        @title: 'Evento'  @UI.HiddenFilter;
    description       @title: 'Descrição';
    amount            @title: 'Valor'  @Measures.ISOCurrency: 'BRL';
    dueDate           @title: 'Vencimento';
    status            @title: 'Situação'  @Common: {
        Text           : status_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'ChargeStatus' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: status, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    pixKey            @title: 'Chave PIX'  @Common: {
        Text           : pixKeyDescription,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'PixKeys', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: pixKey_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'description' },
        ]},
    };
    pixKeyDescription @title: 'Chave PIX'  @UI.HiddenFilter;
    txid              @title: 'Identificador PIX'  @UI.HiddenFilter;
    pixCopyPaste      @title: 'PIX copia e cola'  @UI.HiddenFilter  @UI.Hidden;
    qrCodeUrl         @UI.Hidden  @UI.HiddenFilter;
    receiptMimeType   @UI.Hidden  @UI.HiddenFilter;
    reportedAt        @title: 'Informado em'  @UI.HiddenFilter;
    approvedBy        @UI.Hidden  @UI.HiddenFilter;
    approvedByName    @title: 'Aprovado por'  @UI.HiddenFilter;
    approvedAt        @title: 'Aprovado em'  @UI.HiddenFilter;
    rejectionReason   @title: 'Motivo da rejeição'  @UI.HiddenFilter;
    status_text       @UI.Hidden  @UI.HiddenFilter;
    chargeType_text   @UI.Hidden  @UI.HiddenFilter;
    statusCriticality @UI.Hidden  @UI.HiddenFilter;
    overdue           @title: 'Vencida'  @UI.HiddenFilter;
    hasReceipt        @title: 'Comprovante'  @UI.HiddenFilter;
};
