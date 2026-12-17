// Anotações da tela de Configurações (issue #34; seção 7.0). Cada @UI.FieldGroup
// é uma seção da tela, na ordem daqui: a tela monta os formulários a partir deles,
// e a ação restoreDefaults usa a mesma lista. Parâmetro novo no Settings precisa
// entrar num grupo (test/settings-screen.test.js confere).
using { AdminService } from '../admin-service';

annotate AdminService.Settings with @(
    UI.FieldGroup #General: { Label: 'Geral', Data: [
        { Value: groupName },
        { Value: accentColor },
        { Value: defaultWeekday },
        { Value: defaultTime },
        { Value: durationMin },
        { Value: defaultLocation },
        { Value: timeZone },
        { Value: dbCreatedAt },
    ]},
    UI.FieldGroup #EventTypes: { Label: 'Tipos de evento', Data: [
        { Value: groupedCharges },
    ]},
    UI.FieldGroup #Schedule: { Label: 'Agenda automática', Data: [
        { Value: autoSchedule },
        { Value: weeksAhead },
        { Value: autoPublish },
        { Value: barbecueWithGame },
    ]},
    UI.FieldGroup #Attendance: { Label: 'Presença', Data: [
        { Value: defaultOutfieldSlots },
        { Value: defaultGoalkeeperSlots },
        { Value: confirmationDeadlineHours },
        { Value: allowConfirmAfterDeadline },
        { Value: autoWaitlist },
        { Value: allowWithdrawAfterDeadline },
        { Value: allowBarbecueOnly },
        { Value: suggestBarbecue },
    ]},
    UI.FieldGroup #Guests: { Label: 'Convidados', Data: [
        { Value: guestsInGames },
        { Value: guestsInBarbecue },
        { Value: maxGuestsPerPlayer },
        { Value: guestsOnlyAfterDeadline },
        { Value: guestGameFee },
        { Value: guestBarbecueFee },
        { Value: chargeHost },
    ]},
    UI.FieldGroup #Finance: { Label: 'Financeiro', Data: [
        { Value: monthlyFee },
        { Value: dropInGameFee },
        { Value: defaultBarbecueFee },
        { Value: dueDay },
        { Value: autoGenerateMonthlyFees },
        { Value: monthlyFeeGenerationDay },
        { Value: paymentDeadlineDays },
        { Value: monthlyFeePix_ID },
        { Value: gameFeePix_ID },
        { Value: defaultBarbecuePix_ID },
        { Value: requireReceipt },
        { Value: receiptRetentionMonths },
    ]},
    UI.FieldGroup #Delinquency: { Label: 'Inadimplência', Data: [
        { Value: dueReminders },
        { Value: remindDaysBefore },
        { Value: remindEveryDaysAfter },
        { Value: blockDelinquent },
        { Value: blockGraceDays },
        { Value: blockMinAmount },
        { Value: blockBarbecue },
        { Value: blockVoting },
        { Value: lateFee },
        { Value: lateFeeType },
        { Value: lateFeeAmount },
        { Value: lateFeeSince },
        { Value: showGroupPendingCharges },
    ]},
    UI.FieldGroup #Absences: { Label: 'Faltas', Data: [
        { Value: trackAbsences },
        { Value: withdrawWithoutAbsenceHours },
        { Value: absenceFee },
        { Value: absenceFeeAmount },
        { Value: suspendForAbsences },
        { Value: absencesToSuspend },
        { Value: suspensionGames },
    ]},
    UI.FieldGroup #Voting: { Label: 'Votação', Data: [
        { Value: votingEnabled },
        { Value: openVotingHoursAfter },
        { Value: votingWindowHours },
        { Value: anonymousVotes },
        { Value: mvpEnabled },
        { Value: minGamesForRating },
        { Value: ratingMethod },
        { Value: lastNGames },
        { Value: ratingVisibility },
    ]},
    UI.FieldGroup #GameDay: { Label: 'Dia do jogo e sorteio', Data: [
        { Value: whoDraws },
        { Value: selfCheckin },
        { Value: checkinMinBefore },
        { Value: checkinMinAfter },
        { Value: drawMode },
        { Value: outfieldPlayersPerTeam },
        { Value: goalkeepersPerTeam },
        { Value: autoTeamCount },
        { Value: fixedTeamCount },
        { Value: leftoverPlayers },
        { Value: noGoalkeeper },
        { Value: bibColors },
        { Value: defaultNewcomerRating },
        { Value: strengthLastNGames },
        { Value: statsWeight },
        { Value: balancePositions },
        { Value: avoidRepeatPairs },
        { Value: pairMemoryGames },
        { Value: drawSolutions },
        { Value: drawTolerancePct },
        { Value: latecomerGoesTo },
    ]},
    UI.FieldGroup #Stats: { Label: 'Artilharia e assistências', Data: [
        { Value: statsEnabled },
        { Value: whoRecordsGoals },
        { Value: goalValidation },
        { Value: disputeHours },
        { Value: maxGoalsPerGame },
        { Value: trackOwnGoals },
        { Value: trackMatches },
        { Value: seasonStart },
        { Value: rankingTiebreaker },
    ]},
    UI.FieldGroup #Notifications: { Label: 'Notificações', Data: [
        { Value: confirmationReminderHours },
        { Value: quietHoursStart },
        { Value: quietHoursEnd },
    ]},
    UI.FieldGroup #Security: { Label: 'Segurança', Data: [
        { Value: maxLoginAttempts },
        { Value: loginLockMinutes },
        { Value: inviteValidityDays },
        { Value: resetValidityMinutes },
        { Value: sessionDays },
        { Value: minPasswordLength },
    ]},
    UI.FieldGroup #Privacy: { Label: 'Privacidade', Data: [
        { Value: termsText },
        { Value: termsVersion },
        { Value: requireReacceptance },
    ]},
) {
    ID @UI.Hidden;
    groupName @title: 'Nome do grupo';
    accentColor @title: 'Cor de destaque (#RRGGBB)';
    defaultWeekday @title: 'Dia do jogo';
    defaultTime @title: 'Hora do jogo';
    durationMin @title: 'Duração (minutos)';
    defaultLocation @title: 'Local padrão';
    timeZone @title: 'Fuso horário (nome IANA)';
    dbCreatedAt @title: 'Banco de dados criado em'  @Core.Computed;
    groupedCharges @title: 'Uma cobrança só com o jogador e os convidados';
    autoSchedule @title: 'Criar jogos automaticamente';
    weeksAhead @title: 'Semanas à frente';
    autoPublish @title: 'Publicar ao criar';
    barbecueWithGame @title: 'Criar churrasco junto com o jogo';
    defaultOutfieldSlots @title: 'Vagas de linha';
    defaultGoalkeeperSlots @title: 'Vagas de goleiro';
    confirmationDeadlineHours @title: 'Prazo para confirmar (horas antes)';
    allowConfirmAfterDeadline @title: 'Permitir confirmar depois do prazo';
    autoWaitlist @title: 'Fila de espera automática';
    allowWithdrawAfterDeadline @title: 'Permitir desistir depois do prazo';
    allowBarbecueOnly @title: 'Permitir ir só ao churrasco · ainda sem efeito';
    suggestBarbecue @title: 'Sugerir o churrasco ao confirmar o jogo';
    guestsInGames @title: 'Convidados nos jogos';
    guestsInBarbecue @title: 'Convidados nos eventos sociais';
    maxGuestsPerPlayer @title: 'Máximo por jogador';
    guestsOnlyAfterDeadline @title: 'Convidado só entra depois do prazo dos jogadores';
    guestGameFee @title: 'Diária do convidado (vazio = igual à do avulso)';
    guestBarbecueFee @title: 'Churrasco do convidado (vazio = igual ao padrão) · ainda sem efeito';
    chargeHost @title: 'Cobrar de quem convidou';
    monthlyFee @title: 'Mensalidade';
    dropInGameFee @title: 'Diária do avulso';
    defaultBarbecueFee @title: 'Churrasco por pessoa · ainda sem efeito';
    dueDay @title: 'Dia do vencimento da mensalidade';
    autoGenerateMonthlyFees @title: 'Gerar mensalidades automaticamente';
    monthlyFeeGenerationDay @title: 'Dia de gerar as mensalidades';
    paymentDeadlineDays @title: 'Prazo de pagamento dos eventos (dias)';
    monthlyFeePix @title: 'Chave PIX da mensalidade'  @Common: {
        Text: monthlyFeePixName, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'PixKeys', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: monthlyFeePix_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'description' },
        ]},
    };
    gameFeePix @title: 'Chave PIX da diária'  @Common: {
        Text: gameFeePixName, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'PixKeys', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: gameFeePix_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'description' },
        ]},
    };
    defaultBarbecuePix @title: 'Chave PIX do churrasco'  @Common: {
        Text: defaultBarbecuePixName, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'PixKeys', Parameters: [
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: defaultBarbecuePix_ID, ValueListProperty: 'ID' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'description' },
        ]},
    };
    requireReceipt @title: 'Exigir comprovante';
    receiptRetentionMonths @title: 'Guardar comprovantes por (meses)';
    dueReminders @title: 'Lembrar dos vencimentos';
    remindDaysBefore @title: 'Lembrar quantos dias antes';
    remindEveryDaysAfter @title: 'Depois de vencer, lembrar a cada (dias)';
    blockDelinquent @title: 'Bloquear quem está devendo';
    blockGraceDays @title: 'Tolerância após o vencimento (dias)';
    blockMinAmount @title: 'Só bloquear a partir de (R$)';
    blockBarbecue @title: 'Bloquear também eventos sociais';
    blockVoting @title: 'Bloquear também a votação';
    lateFee @title: 'Cobrar multa por atraso';
    lateFeeType @title: 'Tipo da multa'  @Common: {
        Text: lateFeeType_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Settings.lateFeeType' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: lateFeeType, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    lateFeeAmount @title: 'Valor da multa (% ou R$)';
    lateFeeSince @title: 'Multa vale para vencimentos desde'  @Core.Computed;
    showGroupPendingCharges @title: 'Mostrar as pendências para o grupo';
    trackAbsences @title: 'Registrar faltas';
    withdrawWithoutAbsenceHours @title: 'Desistir sem falta até (horas antes)';
    absenceFee @title: 'Cobrar multa por falta';
    absenceFeeAmount @title: 'Valor da multa por falta';
    suspendForAbsences @title: 'Suspender por faltas';
    absencesToSuspend @title: 'Faltas para suspender';
    suspensionGames @title: 'Jogos de suspensão';
    votingEnabled @title: 'Votação depois do jogo';
    openVotingHoursAfter @title: 'Abrir quantas horas após o fim';
    votingWindowHours @title: 'Tempo aberto para votos e gols (horas)';
    anonymousVotes @title: 'Votos anônimos';
    mvpEnabled @title: 'Escolher o craque da partida';
    minGamesForRating @title: 'Mínimo de jogos para ter nota';
    ratingMethod @title: 'Cálculo da nota'  @Common: {
        Text: ratingMethod_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Settings.ratingMethod' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: ratingMethod, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    lastNGames @title: 'Últimos jogos na nota';
    ratingVisibility @title: 'Quem vê as notas · ainda sem efeito'  @Common: {
        Text: ratingVisibility_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Settings.ratingVisibility' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: ratingVisibility, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    whoDraws @title: 'Quem sorteia os times'  @Common: {
        Text: whoDraws_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Settings.whoDraws' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: whoDraws, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    selfCheckin @title: 'Jogador marca a própria chegada';
    checkinMinBefore @title: 'Check-in abre (minutos antes)';
    checkinMinAfter @title: 'Check-in fecha (minutos depois)';
    drawMode @title: 'Modo do sorteio'  @Common: {
        Text: drawMode_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'DrawModes' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: drawMode, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    outfieldPlayersPerTeam @title: 'Jogadores de linha por time';
    goalkeepersPerTeam @title: 'Goleiros por time';
    autoTeamCount @title: 'Calcular o número de times';
    fixedTeamCount @title: 'Número fixo de times';
    leftoverPlayers @title: 'Jogadores que sobram'  @Common: {
        Text: leftoverPlayers_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Settings.leftoverPlayers' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: leftoverPlayers, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    noGoalkeeper @title: 'Time sem goleiro'  @Common: {
        Text: noGoalkeeper_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Settings.noGoalkeeper' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: noGoalkeeper, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    bibColors @title: 'Cores dos coletes (separadas por vírgula)';
    defaultNewcomerRating @title: 'Força de quem não tem nota (1 a 5)';
    strengthLastNGames @title: 'Últimos jogos na força';
    statsWeight @title: 'Peso de gols e assistências (0 a 1)';
    balancePositions @title: 'Equilibrar posições';
    avoidRepeatPairs @title: 'Evitar repetir duplas';
    pairMemoryGames @title: 'Jogos lembrados para as duplas';
    drawSolutions @title: 'Combinações testadas';
    drawTolerancePct @title: 'Tolerância do equilíbrio (%)';
    latecomerGoesTo @title: 'Atrasado entra no'  @Common: {
        Text: latecomerGoesTo_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Settings.latecomerGoesTo' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: latecomerGoesTo, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    statsEnabled @title: 'Registrar gols e assistências';
    whoRecordsGoals @title: 'Quem lança os gols'  @Common: {
        Text: whoRecordsGoals_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Settings.whoRecordsGoals' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: whoRecordsGoals, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    goalValidation @title: 'Validação dos gols'  @Common: {
        Text: goalValidation_text, TextArrangement: #TextOnly, ValueListWithFixedValues,
        ValueList: { CollectionPath: 'FixedValues', Parameters: [
            { $Type: 'Common.ValueListParameterConstant', ValueListProperty: 'list', Constant: 'Settings.goalValidation' },
            { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: goalValidation, ValueListProperty: 'code' },
            { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'text' },
        ]},
    };
    disputeHours @title: 'Prazo para contestar (horas)';
    maxGoalsPerGame @title: 'Máximo de gols por jogador no jogo';
    trackOwnGoals @title: 'Registrar gol contra';
    trackMatches @title: 'Registrar partidas e placares · ainda sem efeito';
    seasonStart @title: 'Início da temporada (vazio = 1º de janeiro)';
    rankingTiebreaker @title: 'Desempate dos rankings';
    confirmationReminderHours @title: 'Lembrar de confirmar (horas antes do prazo)';
    quietHoursStart @title: 'Horário silencioso: início';
    quietHoursEnd @title: 'Horário silencioso: fim';
    maxLoginAttempts @title: 'Tentativas de login antes de bloquear';
    loginLockMinutes @title: 'Bloqueio do login (minutos)';
    inviteValidityDays @title: 'Validade do convite (dias)';
    resetValidityMinutes @title: 'Validade do link de senha (minutos)';
    sessionDays @title: 'Sessão sem uso expira em (dias)';
    minPasswordLength @title: 'Tamanho mínimo da senha';
    termsText @title: 'Texto dos termos · ainda sem efeito'  @UI.MultiLineText;
    termsVersion @title: 'Versão dos termos';
    requireReacceptance @title: 'Pedir novo aceite quando a versão mudar · ainda sem efeito';
};

annotate AdminService.DrawConstraints with {
    playerA        @title: 'Jogador'  @mandatory;
    playerB        @title: 'Com'  @mandatory;
    constraintType @title: 'Regra'  @mandatory;
    active         @title: 'Ativa';
};

annotate AdminService.SettingsHistory with {
    ID        @UI.Hidden;
    changedAt @title: 'Quando';
    changedBy @title: 'Quem';
    parameter @title: 'Parâmetro';
    oldValue  @title: 'Antes';
    newValue  @title: 'Depois';
};
