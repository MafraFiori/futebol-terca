// Anotações do Início do jogador (issue #16; seção 6.3).
using { PlayerService } from '../player-service';

// Gráfico "Minha evolução" (#46): uma nota por jogo, em ordem de data.
annotate PlayerService.MyMatchRatings with @(
    Aggregation.ApplySupported: {
        Transformations       : [ 'aggregate', 'groupby', 'filter' ],
        PropertyRestrictions  : true,
        GroupableProperties   : [ eventDate, eventTitle, event_ID, player_ID ],
        AggregatableProperties: [ { Property: average } ],
    },
    UI.Chart                  : {
        Title              : 'Minha evolução',
        ChartType          : #Line,
        Dimensions         : [ eventDate ],
        Measures           : [ average ],
        DimensionAttributes: [ { Dimension: eventDate, Role: #Category } ],
        MeasureAttributes  : [ { Measure: average, Role: #Axis1 } ],
    },
    UI.PresentationVariant    : { SortOrder: [ { Property: eventDate } ], Visualizations: [ '@UI.Chart' ] },
) {
    event_ID   @UI.Hidden  @Analytics.Dimension;
    player_ID  @UI.Hidden  @Analytics.Dimension;
    eventTitle @title: 'Jogo'  @Analytics.Dimension  @UI.HiddenFilter;
    eventDate  @title: 'Data do jogo'  @Analytics.Dimension;
    average    @title: 'Nota'  @Analytics.Measure  @Aggregation.default: #AVG;
}

annotate PlayerService.Me with @(
    UI.FieldGroup #Profile : { Data: [ { Value: nickname }, { Value: phone }, { Value: position } ] },
    UI.FieldGroup #Fixed   : { Data: [ { Value: fullName }, { Value: email }, { Value: maskedCpf }, { Value: birthDate } ] },
) {
    fullName       @readonly;
    email          @readonly;
    birthDate      @readonly; // muda pela action updateAccount (#55), com a senha
    fieldRole      @readonly;
    playerType     @readonly;
    status         @readonly;
    isAdmin        @readonly;
    rating         @readonly;
    totalGames     @readonly;
    photoUrl       @readonly  @UI.Hidden;
    positionNote   @UI.Hidden;
    maskedCpf      @title: 'CPF';
    position       @Common: {
        Text: position_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Positions' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: position, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    position_text  @UI.Hidden;
    inEvaluation   @title: 'Em avaliação';
    openAmount     @title: 'Pendências'  @Measures.ISOCurrency: 'BRL';
    openCharges    @title: 'Cobranças em aberto';
    paidThisYear   @title: 'Pago no ano'  @Measures.ISOCurrency: 'BRL';
    attendanceRate @title: 'Presença no ano';
    gamesThisYear  @title: 'Jogos no ano';
    votingOpen     @title: 'Votação aberta';
};
