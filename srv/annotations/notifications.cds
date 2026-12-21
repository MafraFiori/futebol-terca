// Anotações da lista de notificações do jogador (issue #23; seções 3.4 e 6.7).
using { PlayerService } from '../player-service';

annotate PlayerService.MyNotifications with @(
    UI.HeaderInfo         : {
        TypeName      : 'Notificação',
        TypeNamePlural: 'Notificações',
        Title         : { Value: title },
    },
    UI.SelectionFields    : [ type, isRead ],
    UI.LineItem           : [
        { Value: title },
        { Value: text },
        { Value: createdAt },
    ],
    UI.PresentationVariant: { SortOrder: [ { Property: createdAt, Descending: true } ] },
) {
    ID        @UI.Hidden;
    player_ID @UI.Hidden  @UI.HiddenFilter;
    link      @UI.Hidden  @UI.HiddenFilter;
    title     @title: 'Aviso'  @UI.HiddenFilter;
    text      @title: 'Detalhe'  @UI.HiddenFilter;
    createdAt @title: 'Quando'  @UI.HiddenFilter;
    isRead    @title: 'Lida';
    type      @title: 'Tipo'  @Common: {
        Text           : type_text,
        TextArrangement: #TextOnly,
        ValueListWithFixedValues,
        ValueList      : { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'NotificationTypes' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: type, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    type_text @UI.Hidden;
}
