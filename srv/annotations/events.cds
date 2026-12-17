// Anotações dos eventos e presenças (issue #14; seções 4.0, 6.0 e 7.1).
using { futebol } from '../../db/schema';
using { AdminService } from '../admin-service';

annotate futebol.Events with {
    // O título é o texto do ID: quem escolhe um evento (ex.: despesa do caixa, #21) vê o nome.
    ID                   @title: 'ID'  @UI.Hidden  @Common: { Text: title, TextArrangement: #TextOnly };
    eventType            @title: 'Tipo';
    title                @title: 'Título';
    description          @title: 'Descrição';
    eventDate            @title: 'Data';
    startTime            @title: 'Início';
    endTime              @title: 'Fim';
    location             @title: 'Local';
    status               @title: 'Status';
    outfieldSlots        @title: 'Vagas de linha';
    goalkeeperSlots      @title: 'Vagas de goleiro';
    confirmationDeadline @title: 'Confirmar até';
    slots                @title: 'Vagas';
    chargeMode           @title: 'Cobrança';
    paymentTiming        @title: 'Pagamento';
    totalCost            @title: 'Custo total';
    splitAmount          @title: 'Valor do rateio';
    pixKey               @title: 'Chave PIX';
    paymentDeadline      @title: 'Pagar até';
    maxGuests            @title: 'Convidados por jogador';
    audience             @title: 'Público';
    organizer            @title: 'Organizador do dia';
    teamsPublished       @title: 'Times publicados';
    linkedGame           @title: 'Jogo vinculado';
    votingOpenUntil      @title: 'Votação até';
    score                @title: 'Placar';
    notes                @title: 'Observações';
};

annotate futebol.Attendances with {
    ID               @UI.Hidden;
    event            @title: 'Evento';
    player           @title: 'Jogador';
    guest            @title: 'Convidado';
    status           @title: 'Resposta';
    position         @title: 'Posição';
    waitlistPosition @title: 'Posição na espera';
    respondedAt      @title: 'Respondeu em';
    present          @title: 'Presente';
    arrivalOrder     @title: 'Ordem de chegada';
};

annotate AdminService.Events with @(
    UI.HeaderInfo     : {
        TypeName      : 'Evento',
        TypeNamePlural: 'Eventos',
        Title         : { Value: title },
        Description   : { Value: eventTypeName },
    },
    UI.SelectionFields: [ eventType_ID, status, eventDate ],
    // Período: a data vira um intervalo (de/até) na barra de filtros.
    Capabilities.FilterRestrictions.FilterExpressionRestrictions: [
        { Property: eventDate, AllowedExpressions: 'SingleRange' },
    ],
    UI.LineItem       : [
        { Value: eventDate },
        { Value: startTime },
        { Value: title },
        { Value: location },
        { Value: status, Criticality: statusCriticality },
        { Value: confirmedCount },
        { Value: confirmationDeadline },
    ],
    UI.FieldGroup #Main: { Data: [
        { Value: eventType_ID }, { Value: title }, { Value: eventDate }, { Value: startTime },
        { Value: endTime }, { Value: location }, { Value: description },
    ]},
    UI.FieldGroup #Attendance: { Data: [
        { Value: outfieldSlots }, { Value: goalkeeperSlots }, { Value: confirmationDeadline }, { Value: maxGuests },
    ]},
    // Sem a ordem da lista, a SmartTable traria do mais antigo; o admin quer o próximo jogo primeiro.
    UI.PresentationVariant: { SortOrder: [ { Property: eventDate, Descending: true } ] },
) {
    // Sem @mandatory: quem não informa ganha o "Jogo de terça" (fillDefaults).
    eventType            @Common: {
        Text           : eventTypeName,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'EventTypes', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: eventType_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'name' },
        ]},
    };
    eventDate            @mandatory;
    eventTypeName        @title: 'Tipo'  @UI.HiddenFilter;
    eventCategory        @UI.Hidden;
    status               @readonly  @Common: {
        Text           : status_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'EventStatus' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: status, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    status_text          @title: 'Status (texto)'  @UI.Hidden;
    chargeMode           @Common: {
        Text           : chargeMode_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'ChargeModes' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: chargeMode, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    paymentTiming           @Common: {
        Text           : paymentTiming_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'PaymentTimings' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: paymentTiming, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    paymentTiming_text @title: 'Pagamento (texto)'  @UI.Hidden;
    chargeMode_text      @title: 'Cobrança (texto)'  @UI.Hidden;
    pixKey               @Common: {
        Text           : pixKeyDescription,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'PixKeys', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: pixKey_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'description' },
        ]},
    };
    pixKeyDescription    @title: 'Chave PIX'  @UI.HiddenFilter;
    statusCriticality    @UI.Hidden;
    confirmedCount       @title: 'Confirmados';
    waitlistCount        @title: 'Na espera';
    // Prestação de contas (#28): calculados no servidor, sem filtro nem ordenação.
    accountIncome        @title: 'Arrecadado'  @UI.HiddenFilter;
    accountReceivable    @title: 'A receber'  @UI.HiddenFilter;
    accountExpenses      @title: 'Custo real'  @UI.HiddenFilter;
    accountBalance       @title: 'Sobra ou falta'  @UI.HiddenFilter;
    accountProjected     @title: 'Se todos pagarem'  @UI.HiddenFilter;
    accountPaid          @title: 'Pagamentos'  @UI.HiddenFilter;
    accountOpen          @title: 'Em aberto'  @UI.HiddenFilter;
    accountResult        @title: 'Resultado'  @UI.HiddenFilter;
    accountCriticality   @UI.Hidden;
    accountText          @UI.Hidden;
    // Calculados ou controlados por actions de outras issues
    splitAmount          @readonly;
    teamsPublished       @readonly;
    organizer            @readonly; // só pela action setOrganizer (#29)
    organizerName        @title: 'Organizador do dia'  @UI.HiddenFilter;
    votingOpenUntil      @readonly;
};

annotate AdminService.PixKeys with {
    ID          @Common: { Text: description, TextArrangement: #TextOnly };
    description @title: 'Nome da chave';
};

annotate AdminService.EventTypes with {
    ID   @Common: { Text: name, TextArrangement: #TextOnly };
    name @title: 'Tipo';
};

annotate AdminService.Attendances with @(
    UI.LineItem: [
        { Value: participantName },
        { Value: position },
        { Value: status, Criticality: statusCriticality },
        { Value: waitlistPosition },
        { Value: priceTierName },
        { Value: respondedAt },
    ],
    // Nome calculado no servidor: não ordena nem filtra no banco.
    Capabilities.SortRestrictions  : { NonSortableProperties: [ participantName, isGuest ] },
    Capabilities.FilterRestrictions: { NonFilterableProperties: [ participantName, isGuest ] },
) {
    participantName   @title: 'Participante';
    isGuest           @UI.Hidden;
    playerName        @title: 'Jogador';
    playerNickname    @title: 'Apelido';
    guestName         @title: 'Convidado';
    hostName          @title: 'Convidado de';
    priceTierName     @title: 'Faixa';
    status            @Common: { Text: status_text, TextArrangement: #TextOnly };
    position          @Common: { Text: position_text, TextArrangement: #TextOnly };
    status_text       @title: 'Resposta (texto)'  @UI.Hidden;
    position_text     @title: 'Posição (texto)'  @UI.Hidden;
    statusCriticality @UI.Hidden;
};


// ---------- Tipos de evento (#25; seção 7.0.1) ----------

annotate futebol.EventTypes with {
    name                      @title: 'Tipo';
    category                  @title: 'Categoria';
    icon                      @title: 'Ícone';
    color                     @title: 'Cor';
    defaultChargeMode         @title: 'Cobrança padrão';
    defaultPaymentTiming      @title: 'Pagamento padrão';
    defaultPixKey             @title: 'Chave PIX padrão';
    allowGuests               @title: 'Aceita convidados';
    defaultMaxGuests          @title: 'Convidados por jogador';
    limitSlots                @title: 'Limitar vagas';
    defaultSlots              @title: 'Vagas';
    confirmationDeadlineHours @title: 'Prazo para confirmar (horas antes)';
    paymentDeadlineDays       @title: 'Prazo para pagar (dias depois)';
    active                    @title: 'Ativo';
};

annotate AdminService.EventTypes with @(
    UI.HeaderInfo: { TypeName: 'Tipo de evento', TypeNamePlural: 'Tipos de evento', Title: { Value: name } },
    UI.LineItem  : [
        { Value: name },
        { Value: category },
        { Value: defaultChargeMode },
        { Value: icon },
        { Value: color },
        { Value: active },
    ],
    UI.PresentationVariant: { SortOrder: [ { Property: category }, { Property: name } ] },
) {
    category               @Common: {
        Text           : category_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'EventCategories' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: category, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    category_text          @title: 'Categoria (texto)'  @UI.Hidden;
    defaultChargeMode      @Common: {
        Text           : defaultChargeMode_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'ChargeModes' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: defaultChargeMode, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    defaultPaymentTiming      @Common: {
        Text           : defaultPaymentTiming_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'PaymentTimings' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: defaultPaymentTiming, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    defaultPaymentTiming_text @title: 'Pagamento padrão (texto)'  @UI.Hidden;
    defaultChargeMode_text @title: 'Cobrança (texto)'  @UI.Hidden;
    defaultPixKey          @Common: {
        ValueListWithFixedValues,
        ValueList: { CollectionPath: 'PixKeys', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: defaultPixKey_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'description' },
        ]},
    };
    createdAt  @UI.Hidden;
    createdBy  @UI.Hidden;
    modifiedAt @UI.Hidden;
    modifiedBy @UI.Hidden;
};

annotate futebol.EventTypePrices with {
    ID          @UI.Hidden;
    eventType   @UI.Hidden;
    description @title: 'Faixa';
    amount      @title: 'Valor'  @Measures.ISOCurrency: 'BRL';
    forGuest    @title: 'De convidado';
    sortOrder   @title: 'Ordem';
};

annotate futebol.EventPrices with {
    ID          @UI.Hidden;
    event       @UI.Hidden;
    description @title: 'Faixa';
    amount      @title: 'Valor'  @Measures.ISOCurrency: 'BRL';
    forGuest    @title: 'De convidado';
    sortOrder   @title: 'Ordem';
};

annotate AdminService.EventPrices with @(
    UI.LineItem: [ { Value: description }, { Value: amount }, { Value: forGuest } ],
    UI.PresentationVariant: { SortOrder: [ { Property: sortOrder } ] },
);

annotate AdminService.Events with {
    eventTypeIcon     @UI.Hidden;
    eventTypeColor    @UI.Hidden;
    hasCover          @UI.Hidden;
    linkedGameTitle   @title: 'Jogo vinculado'  @UI.HiddenFilter;
    linkedGame        @Common: { Text: linkedGameTitle, TextArrangement: #TextOnly };
};
