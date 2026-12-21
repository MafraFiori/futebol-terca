// Anotações dos jogadores (issue #12; seções 4.0, 6.0 e 7.1). Alimentam os
// smart controls do app do admin: colunas, filtros, formulários e dropdowns.
using { futebol } from '../../db/schema';
using { AdminService } from '../admin-service';

// Rótulos valem para todos os serviços que expõem Players.
annotate futebol.Players with {
    // O nome é o texto do ID: quem escolhe um jogador (ex.: nova cobrança, #20) vê o nome.
    ID                   @title: 'ID'  @UI.Hidden  @Common: { Text: fullName, TextArrangement: #TextOnly };
    fullName             @title: 'Nome completo';
    nickname             @title: 'Apelido';
    email                @title: 'E-mail';
    cpf                  @title: 'CPF';
    birthDate            @title: 'Nascimento';
    phone                @title: 'Telefone';
    position             @title: 'Posição';
    fieldRole            @title: 'Função na linha';
    initialRating        @title: 'Rating inicial';
    playerType           @title: 'Tipo';
    status               @title: 'Status';
    isAdmin              @title: 'Administrador';
    acceptedTermsVersion @title: 'Versão dos termos aceita';
    rating               @title: 'Rating';
    absences             @title: 'Faltas';
    suspendedUntil       @title: 'Suspenso até';
    totalGames           @title: 'Jogos';
    photoUrl             @UI.Hidden;
};

annotate AdminService.Players with @(
    UI.HeaderInfo      : {
        TypeName      : 'Jogador',
        TypeNamePlural: 'Jogadores',
        Title         : { Value: fullName },
        Description   : { Value: nickname },
    },
    UI.SelectionFields : [ status, playerType, position, isAdmin ],
    // Sim/Não é um valor só: o SmartFilterBar mostra um dropdown em vez de
    // campo com ajuda de valores.
    Capabilities.FilterRestrictions.FilterExpressionRestrictions: [
        { Property: isAdmin, AllowedExpressions: 'SingleValue' },
    ],
    UI.LineItem        : [
        { Value: fullName },
        { Value: nickname },
        { Value: email },
        { Value: playerType },
        { Value: status, Criticality: statusCriticality },
        { Value: rating },
        { Value: attendanceRate },
        { Value: openAmount },
    ],
    UI.FieldGroup #PersonalData: { Data: [
        { Value: fullName }, { Value: nickname }, { Value: email },
        { Value: cpf }, { Value: birthDate }, { Value: phone },
    ]},
    UI.FieldGroup #Group: { Data: [
        { Value: playerType }, { Value: position }, { Value: fieldRole }, { Value: initialRating },
    ]},
    UI.FieldGroup #Account: { Data: [
        { Value: status }, { Value: isAdmin }, { Value: rating }, { Value: totalGames },
        { Value: lgpdAcceptedAt }, { Value: acceptedTermsVersion },
    ]},
) {
    // Status e admin mudam por ações próprias (convite #13; inativar e tornar
    // admin #14); o resto é calculado ou controlado pelo login.
    status               @readonly;
    isAdmin              @readonly;
    rating               @readonly;
    totalGames           @readonly;
    absences             @readonly;
    // Da conta (#49): só no AdminService.
    mustChangePassword   @readonly  @title: 'Trocar senha no próximo login';
    lgpdAcceptedAt       @readonly  @title: 'Aceitou os termos em';
    acceptedTermsVersion @readonly;
    photoUrl             @readonly;

    fullName             @mandatory;
    email                @mandatory;
    cpf                  @mandatory;
    birthDate            @mandatory;

    statusCriticality    @UI.Hidden;
    accountFieldControl  @UI.Hidden;
    personalFieldControl @UI.Hidden;

    // Dados da conta da pessoa (#51, decisão M6): o servidor também recusa.
    email                @Common.FieldControl: accountFieldControl;
    cpf                  @Common.FieldControl: accountFieldControl;
    birthDate            @Common.FieldControl: accountFieldControl;
    fullName             @Common.FieldControl: personalFieldControl;
    nickname             @Common.FieldControl: personalFieldControl;
    phone                @Common.FieldControl: personalFieldControl;
    attendanceRate       @title: '% presença'  @Measures.Unit: '%';
    openAmount           @title: 'Pendência (R$)';
    pendingInvitationUntil @title: 'Convite válido até';
    status_text          @title: 'Status (texto)'  @UI.Hidden;
    playerType_text      @title: 'Tipo (texto)'  @UI.Hidden;
    position_text        @title: 'Posição (texto)'  @UI.Hidden;
    fieldRole_text       @title: 'Função na linha (texto)'  @UI.Hidden;

    status               @Common: {
        Text           : status_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'PlayerStatus' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: status, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    playerType           @Common: {
        Text           : playerType_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'PlayerTypes' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: playerType, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    position             @Common: {
        Text           : position_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Positions' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: position, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    fieldRole            @Common: {
        Text           : fieldRole_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'FieldRoles' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: fieldRole, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
};

annotate AdminService.FixedValues with {
    list @title: 'Lista';
    // Common.Text diz aos smart controls que "text" é a descrição do código:
    // sem isso, o dropdown mostra ACTIVE em vez de Ativo.
    code @title: 'Código'  @Common: { Text: text, TextArrangement: #TextOnly };
    text @title: 'Descrição';
};
