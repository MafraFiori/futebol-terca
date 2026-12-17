// Anotações do Início do jogador (issue #16; seção 6.3).
using { PlayerService } from '../player-service';

annotate PlayerService.Me with @(
    UI.FieldGroup #Profile : { Data: [ { Value: nickname }, { Value: phone }, { Value: position } ] },
    UI.FieldGroup #Fixed   : { Data: [ { Value: fullName }, { Value: email }, { Value: maskedCpf } ] },
) {
    fullName       @readonly;
    email          @readonly;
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
