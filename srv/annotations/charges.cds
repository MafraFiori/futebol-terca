// Anotações das cobranças do jogador (issues #18 e #19; seções 5.2 e 6.6): colunas,
// filtros e textos dos smart controls da tela Financeiro.
using { PlayerService } from '../player-service';

annotate PlayerService.MyCharges with @(
    UI.HeaderInfo     : {
        TypeName      : 'Cobrança',
        TypeNamePlural: 'Cobranças',
        Title         : { Value: description },
        Description   : { Value: chargeType_text },
    },
    UI.SelectionFields: [ chargeType, referenceMonth, dueDate ],
    Capabilities.FilterRestrictions.FilterExpressionRestrictions: [
        { Property: dueDate, AllowedExpressions: 'SingleRange' },
    ],
    UI.LineItem       : [
        { Value: description },
        { Value: chargeType },
        { Value: dueDate },
        { Value: amount },
        { Value: status, Criticality: statusCriticality },
    ],
    UI.PresentationVariant: { SortOrder: [ { Property: dueDate, Descending: true } ] },
) {
    ID                @UI.Hidden;
    player_ID         @UI.Hidden  @UI.HiddenFilter;
    eventId           @UI.Hidden  @UI.HiddenFilter;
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
    eventTitle        @title: 'Evento'  @UI.HiddenFilter;
    eventDate         @title: 'Data do evento'  @UI.HiddenFilter;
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
    pixReceiverName   @title: 'Favorecido'  @UI.HiddenFilter;
    pixKeyValue       @title: 'Chave PIX'  @UI.HiddenFilter;
    txid              @title: 'Identificador'  @UI.HiddenFilter;
    pixCopyPaste      @title: 'PIX copia e cola'  @UI.HiddenFilter;
    qrCodeUrl         @title: 'QR Code'  @UI.HiddenFilter;
    reportedAt        @title: 'Pagamento informado em'  @UI.HiddenFilter;
    approvedAt        @title: 'Aprovado em'  @UI.HiddenFilter;
    rejectionReason   @title: 'Motivo da rejeição'  @UI.HiddenFilter;
    createdAt         @title: 'Criada em'  @UI.HiddenFilter;
    status_text       @UI.Hidden  @UI.HiddenFilter;
    chargeType_text   @UI.Hidden  @UI.HiddenFilter;
    statusCriticality @UI.Hidden  @UI.HiddenFilter;
    overdue           @title: 'Vencida'  @UI.HiddenFilter;
    payable           @UI.Hidden  @UI.HiddenFilter;
    hasReceipt        @title: 'Comprovante enviado'  @UI.HiddenFilter;
    receiptMimeType   @UI.Hidden  @UI.HiddenFilter;
};
