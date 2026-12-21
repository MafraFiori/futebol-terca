// Anotações da votação (issue #22): notas da partida no admin (só agregados)
// e a cédula do jogador.
using { AdminService } from '../admin-service';
using { PlayerService } from '../player-service';

annotate AdminService.EventRatings with @(
    UI.LineItem           : [
        { Value: playerName },
        { Value: average },
        { Value: votes },
        { Value: mvpVotes },
    ],
    UI.PresentationVariant: { SortOrder: [ { Property: average, Descending: true } ] },
) {
    // player_ID e event_ID vêm de Players.ID e Events.ID e herdariam o texto
    // (fullName, title) que não existe aqui.
    event_ID       @UI.Hidden  @Common.Text: null;
    player_ID      @UI.Hidden  @Common.Text: playerName;
    playerName     @title: 'Jogador';
    playerNickname @title: 'Apelido';
    average        @title: 'Nota média';
    votes          @title: 'Votos';
    mvpVotes       @title: 'Votos de craque';
};

annotate AdminService.PlayerRatings with {
    player_ID @UI.Hidden  @Common.Text: null;
    rating    @title: 'Rating (média das médias)';
    games     @title: 'Jogos avaliados';
};

annotate AdminService.Events with {
    votingClosedAt   @title: 'Votação encerrada em'  @readonly;
    ballotsTotal     @title: 'Cédulas';
    ballotsSubmitted @title: 'Votos enviados';
};

annotate PlayerService.BallotItems with {
    position @Common: { Text: position_text, TextArrangement: #TextOnly };
};
