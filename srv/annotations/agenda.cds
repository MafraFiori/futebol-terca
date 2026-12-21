// Anotações da agenda do jogador (issue #15; seções 5.2 e 6.4): colunas, filtros
// e textos dos smart controls do app do jogador.
using { PlayerService } from '../player-service';

annotate PlayerService.MyEvents with @(
    UI.HeaderInfo     : {
        TypeName      : 'Evento',
        TypeNamePlural: 'Eventos',
        Title         : { Value: title },
        Description   : { Value: eventTypeName },
    },
    UI.SelectionFields: [ eventDate, status ],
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
        { Value: spotsLeft },
        { Value: priceInfo },
        { Value: eventStatus },
    ],
) {
    ID                    @UI.Hidden;
    player_ID             @UI.Hidden  @UI.HiddenFilter;
    eventId               @UI.Hidden  @UI.HiddenFilter;
    title                 @title: 'Evento';
    eventTypeName         @title: 'Tipo';
    eventCategory         @UI.Hidden;
    eventTypeIcon         @UI.Hidden; // #25: ícone, cor e capa do tipo na agenda
    eventTypeColor        @UI.Hidden;
    hasCover              @UI.Hidden;
    linkedGameId          @UI.Hidden;
    // #26: cobrança do evento social
    priceInfo             @title: 'Valor'  @UI.HiddenFilter;
    chargeMode            @UI.Hidden;
    splitAmount           @UI.Hidden;
    priceTier_ID          @UI.Hidden;
    priceTierName         @title: 'Minha faixa'  @UI.HiddenFilter;
    eventDate             @title: 'Data';
    startTime             @title: 'Início';
    endTime               @title: 'Fim';
    location              @title: 'Local';
    description           @title: 'Descrição';
    confirmationDeadline  @title: 'Confirmar até';
    outfieldSlots         @title: 'Vagas de linha';
    goalkeeperSlots       @title: 'Vagas de goleiro';
    slots                 @title: 'Vagas';
    status                @title: 'Minha resposta'  @Common: {
        Text           : status_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'AttendanceStatus' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: status, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    eventStatus           @title: 'Situação do evento'  @UI.HiddenFilter  @Common: { Text: eventStatus_text, TextArrangement: #TextOnly };
    position              @title: 'Posição'  @UI.HiddenFilter  @Common: { Text: position_text, TextArrangement: #TextOnly };
    waitlistPosition      @title: 'Posição na espera'  @UI.HiddenFilter;
    respondedAt           @title: 'Respondi em'  @UI.HiddenFilter;
    status_text           @UI.Hidden  @UI.HiddenFilter;
    eventStatus_text      @UI.Hidden  @UI.HiddenFilter;
    position_text         @UI.Hidden  @UI.HiddenFilter;
    statusCriticality     @UI.Hidden  @UI.HiddenFilter;
    confirmedCount        @title: 'Confirmados'  @UI.HiddenFilter;
    totalSlots            @title: 'Total de vagas'  @UI.HiddenFilter;
    outfieldConfirmed     @UI.Hidden  @UI.HiddenFilter;
    goalkeeperConfirmed   @UI.Hidden  @UI.HiddenFilter;
    spotsLeft             @title: 'Vagas restantes'  @UI.HiddenFilter;
    slotsPercent          @UI.Hidden  @UI.HiddenFilter;
    startsAt              @UI.Hidden  @UI.HiddenFilter;
    canConfirm            @UI.Hidden  @UI.HiddenFilter;
    confirmGoesToWaitlist @UI.Hidden  @UI.HiddenFilter;
    confirmHint           @UI.Hidden  @UI.HiddenFilter;
    canDecline            @UI.Hidden  @UI.HiddenFilter;
    declineHint           @UI.Hidden  @UI.HiddenFilter;
    // #27: convidados
    isGameDay             @UI.Hidden  @UI.HiddenFilter; // #29
    teamsPublished        @UI.Hidden  @UI.HiddenFilter; // #31
    guestsLeft            @UI.Hidden  @UI.HiddenFilter;
    guestHint             @UI.Hidden  @UI.HiddenFilter;
    guestRules            @UI.Hidden  @UI.HiddenFilter;
    myGuests              @UI.Hidden  @UI.HiddenFilter;
};

// Meus convidados (#27): a seção do detalhe do evento.
annotate PlayerService.MyGuests with {
    ID                @UI.Hidden;
    host_ID           @UI.Hidden;
    guestId           @UI.Hidden;
    eventId           @UI.Hidden;
    name              @title: 'Convidado';
    phone             @title: 'Telefone';
    position          @title: 'Posição'  @Common: { Text: position_text, TextArrangement: #TextOnly };
    status            @title: 'Situação'  @Common: { Text: status_text, TextArrangement: #TextOnly };
    waitlistPosition  @title: 'Posição na espera';
    priceTierName     @title: 'Faixa';
    status_text       @UI.Hidden;
    position_text     @UI.Hidden;
    statusCriticality @UI.Hidden;
};

annotate PlayerService.EventAttendees with @(
    UI.LineItem: [
        { Value: playerName },
        { Value: invitedBy },
        { Value: position },
        { Value: status, Criticality: statusCriticality },
        { Value: waitlistPosition },
    ],
    // Confirmados primeiro, depois a fila na ordem.
    UI.PresentationVariant: { SortOrder: [
        { Property: status },
        { Property: waitlistPosition },
        { Property: playerName },
    ]},
) {
    ID                @UI.Hidden;
    eventId           @UI.Hidden;
    playerName        @title: 'Jogador';
    playerNickname    @title: 'Apelido';
    invitedBy         @title: 'Convidado de';
    position          @title: 'Posição'  @Common: { Text: position_text, TextArrangement: #TextOnly };
    status            @title: 'Situação'  @Common: { Text: status_text, TextArrangement: #TextOnly };
    waitlistPosition  @title: 'Posição na espera';
    respondedAt       @title: 'Respondeu em';
    status_text       @UI.Hidden;
    position_text     @UI.Hidden;
    statusCriticality @UI.Hidden;
};
