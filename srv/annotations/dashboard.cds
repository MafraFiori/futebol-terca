// Anotações do painel do admin (issue #24; seção 7.1): gráficos agregáveis
// (presença por jogo e inadimplência por mês) e textos dos números do topo.
using { AdminService } from '../admin-service';

annotate AdminService.AttendanceFacts with @(
    Aggregation.ApplySupported: {
        Transformations       : [ 'aggregate', 'groupby', 'filter' ],
        PropertyRestrictions  : true,
        GroupableProperties   : [ eventDate, event_ID, eventTitle ],
        AggregatableProperties: [ { Property: confirmed } ],
    },
    UI.Chart                  : {
        Title              : 'Presença por jogo',
        ChartType          : #Column,
        Dimensions         : [ eventDate ],
        Measures           : [ confirmed ],
        DimensionAttributes: [ { Dimension: eventDate, Role: #Category } ],
        MeasureAttributes  : [ { Measure: confirmed, Role: #Axis1 } ],
    },
    UI.PresentationVariant    : { SortOrder: [ { Property: eventDate } ], Visualizations: [ '@UI.Chart' ] },
) {
    ID         @UI.Hidden  @UI.HiddenFilter;
    // Campo vindo por caminho herda as anotações de Events: anotado aqui de novo.
    event_ID   @title: 'Jogo'  @Analytics.Dimension  @UI.Hidden  @Common.Text: eventTitle;
    eventDate  @title: 'Data do jogo'  @Analytics.Dimension;
    eventTitle @title: 'Jogo'  @Analytics.Dimension  @UI.HiddenFilter;
    confirmed  @title: 'Confirmados'  @Analytics.Measure  @Aggregation.default: #SUM;
}

annotate AdminService.OpenChargeFacts with @(
    Aggregation.ApplySupported: {
        Transformations       : [ 'aggregate', 'groupby', 'filter' ],
        PropertyRestrictions  : true,
        GroupableProperties   : [ dueMonth, status, player_ID ],
        AggregatableProperties: [ { Property: amount } ],
    },
    UI.Chart                  : {
        Title              : 'Inadimplência por mês de vencimento',
        ChartType          : #Column,
        Dimensions         : [ dueMonth ],
        Measures           : [ amount ],
        DimensionAttributes: [ { Dimension: dueMonth, Role: #Category } ],
        MeasureAttributes  : [ { Measure: amount, Role: #Axis1 } ],
    },
    UI.PresentationVariant    : { SortOrder: [ { Property: dueMonth } ], Visualizations: [ '@UI.Chart' ] },
) {
    ID        @UI.Hidden  @UI.HiddenFilter;
    player_ID @title: 'Jogador'  @Analytics.Dimension  @UI.Hidden;
    status    @title: 'Situação'  @Analytics.Dimension  @UI.Hidden;
    dueDate   @title: 'Vencimento'  @UI.Hidden;
    dueMonth  @title: 'Mês de vencimento'  @Analytics.Dimension;
    amount    @title: 'Em atraso'  @Analytics.Measure  @Aggregation.default: #SUM  @Measures.ISOCurrency: 'BRL';
}
