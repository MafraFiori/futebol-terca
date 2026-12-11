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
    // Calculados ou controlados por actions de outras issues
    splitAmount          @readonly;
    teamsPublished       @readonly;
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
        { Value: playerName },
        { Value: position },
        { Value: status, Criticality: statusCriticality },
        { Value: waitlistPosition },
        { Value: respondedAt },
    ],
) {
    playerName        @title: 'Jogador';
    playerNickname    @title: 'Apelido';
    status            @Common: { Text: status_text, TextArrangement: #TextOnly };
    position          @Common: { Text: position_text, TextArrangement: #TextOnly };
    status_text       @title: 'Resposta (texto)'  @UI.Hidden;
    position_text     @title: 'Posição (texto)'  @UI.Hidden;
    statusCriticality @UI.Hidden;
};

