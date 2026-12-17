// Anotações dos rankings (issue #33; seção 7.0.3): colunas da tabela e os filtros
// de período e tipo de evento. O quadro vem da aba (beforeRebindTable).
using { PlayerService } from '../player-service';

annotate PlayerService.Rankings with @(
    UI.SelectionFields: [ period, eventType_ID ],
    Capabilities.FilterRestrictions.FilterExpressionRestrictions: [
        { Property: period, AllowedExpressions: 'SingleValue' },
        { Property: eventType_ID, AllowedExpressions: 'SingleValue' },
    ],
    UI.LineItem       : [
        { Value: position },
        { Value: name },
        { Value: total },
        { Value: games },
        { Value: detail },
    ],
) {
    board          @UI.Hidden  @UI.HiddenFilter;
    player_ID      @UI.Hidden  @UI.HiddenFilter;
    position       @title: 'Posição'  @UI.HiddenFilter;
    name           @title: 'Jogador'  @UI.HiddenFilter;
    fullName       @title: 'Nome completo'  @UI.HiddenFilter;
    nickname       @title: 'Apelido'  @UI.HiddenFilter;
    total          @title: 'Total'  @UI.HiddenFilter;
    average        @title: 'Média por jogo'  @UI.HiddenFilter;
    detail         @title: 'Aproveitamento'  @UI.HiddenFilter;
    goals          @title: 'Gols'  @UI.HiddenFilter;
    assists        @title: 'Assistências'  @UI.HiddenFilter;
    contributions  @title: 'G+A'  @UI.HiddenFilter;
    mvpVotes       @title: 'Votos de craque'  @UI.HiddenFilter;
    games          @title: 'Jogos'  @UI.HiddenFilter;
    attendanceRate @title: '% presença'  @UI.HiddenFilter;
    mine           @UI.Hidden  @UI.HiddenFilter;
    period_text    @UI.Hidden  @UI.HiddenFilter;
    period         @title: 'Período'  @Common: {
        FilterDefaultValue: 'SEASON',
        Text           : period_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'RankingPeriods' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: period, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    eventType_ID   @title: 'Tipo de jogo'  @Common: {
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'MatchTypes', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: eventType_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'name' },
        ]},
    };
};

annotate PlayerService.MatchTypes with {
    ID   @title: 'Tipo'  @Common: { Text: name, TextArrangement: #TextOnly };
    name @title: 'Tipo de jogo';
};

annotate PlayerService.FixedValues with {
    code @title: 'Código'  @Common: { Text: text, TextArrangement: #TextOnly };
    text @title: 'Descrição';
};

annotate PlayerService.Me with {
    seasonGoals    @title: 'Gols na temporada';
    seasonAssists  @title: 'Assistências na temporada';
    seasonGames    @title: 'Jogos na temporada';
    scorerPosition @title: 'Posição na artilharia';
};
