using { futebol } from '../db/schema';

// Serviço do app do Jogador (seção 5.2), servido em /odata/v2/player pelo adapter.
// As próximas issues completam (#16 perfil e CPF mascarado, #15 agenda, #19 financeiro...).
@requires: 'Player'
service PlayerService {
    // Cada jogador só enxerga a própria linha.
    @readonly
    @restrict: [{ grant: 'READ', where: 'ID = $user' }]
    entity Me as projection on futebol.Players {
        ID, fullName, nickname, email, phone, position, fieldRole,
        playerType, status, isAdmin, rating, totalGames
    };

    // Regras que o jogador vê na tela (#11; seção 7.0): "confirmação até 16h",
    // "você pode levar até 2 convidados". Só leitura e só o que interessa a ele:
    // nada de segurança, PIX (vem na cobrança) ou parâmetros internos do sorteio.
    @readonly
    entity PublicSettings as projection on futebol.Settings {
        ID, groupName, accentColor, defaultWeekday, defaultTime, timeZone, durationMin, defaultLocation,
        // Presença
        defaultOutfieldSlots, defaultGoalkeeperSlots, confirmationDeadlineHours,
        allowConfirmAfterDeadline, autoWaitlist, allowWithdrawAfterDeadline,
        allowBarbecueOnly, suggestBarbecue,
        // Convidados
        guestsInGames, guestsInBarbecue, maxGuestsPerPlayer, guestsOnlyAfterDeadline,
        guestGameFee, guestBarbecueFee, chargeHost,
        // Financeiro e inadimplência
        monthlyFee, dropInGameFee, defaultBarbecueFee, dueDay, paymentDeadlineDays, requireReceipt,
        blockDelinquent, blockGraceDays, blockMinAmount, blockBarbecue, blockVoting,
        lateFee, lateFeeType, lateFeeAmount, showGroupPendingCharges,
        // Faltas
        trackAbsences, withdrawWithoutAbsenceHours, absenceFee, absenceFeeAmount,
        suspendForAbsences, absencesToSuspend, suspensionGames,
        // Votação
        votingEnabled, anonymousVotes, mvpEnabled, minGamesForRating, ratingVisibility,
        // Dia do jogo e artilharia
        selfCheckin, checkinMinBefore, checkinMinAfter, drawMode,
        statsEnabled, whoRecordsGoals, goalValidation, disputeHours, maxGoalsPerGame,
        trackOwnGoals, seasonStart,
        // Conta e termos
        minPasswordLength, termsVersion
    };
}
