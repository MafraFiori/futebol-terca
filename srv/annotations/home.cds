// Anotações do Início do jogador (issue #16; seção 6.3).
using { PlayerService } from '../player-service';

annotate PlayerService.Me with {
    maskedCpf      @title: 'CPF';
    position       @Common: { Text: position_text, TextArrangement: #TextOnly };
    position_text  @UI.Hidden;
    inEvaluation   @title: 'Em avaliação';
    openAmount     @title: 'Pendências'  @Measures.ISOCurrency: 'BRL';
    openCharges    @title: 'Cobranças em aberto';
    paidThisYear   @title: 'Pago no ano'  @Measures.ISOCurrency: 'BRL';
    attendanceRate @title: 'Presença no ano';
    gamesThisYear  @title: 'Jogos no ano';
    votingOpen     @title: 'Votação aberta';
};
