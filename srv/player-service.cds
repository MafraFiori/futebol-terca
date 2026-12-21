using { futebol } from '../db/schema';
using from './annotations/agenda';
using from './annotations/home';
using from './annotations/charges';
using from './annotations/notifications';
using from './annotations/rankings';

// Serviço do app do Jogador (seção 5.2), servido em /odata/v2/player pelo adapter.
// As próximas issues completam (#23 notificações, #32 gols...).
@requires: 'Player'
service PlayerService {
    // Cada jogador só enxerga a própria linha. No perfil (#45) ele muda só
    // apelido, telefone e posição: os outros campos são @readonly
    // (srv/annotations/home.cds), e o CAP ignora o que vier neles.
    @Capabilities: { InsertRestrictions.Insertable: false, DeleteRestrictions.Deletable: false }
    @restrict: [{ grant: [ 'READ', 'UPDATE' ], where: 'ID = $user' }]
    entity Me as projection on futebol.Players {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        ID, fullName, nickname, email, phone, position, fieldRole,
        birthDate, // o próprio nascimento: o perfil corrige (#55)
        playerType, status, isAdmin, rating, totalGames, photoUrl,
        // Início (#16; seção 6.3). O CPF só sai mascarado (***.456.789-**):
        // o número inteiro não está nesta projeção.
        virtual null as maskedCpf      : String(14),
        virtual null as position_text  : String(60),
        virtual null as inEvaluation   : Boolean, // menos jogos avaliados que o mínimo da configuração
        virtual null as openAmount     : Decimal(9, 2), // cobranças ainda não quitadas
        virtual null as openCharges    : Integer,
        virtual null as paidThisYear   : Decimal(9, 2), // aprovadas no ano (tile do Financeiro, #19)
        virtual null as attendanceRate : Integer, // % dos jogos realizados no ano em que confirmou
        virtual null as gamesThisYear  : Integer,
        virtual null as votingOpen     : Boolean, // há votação aberta esperando o voto dele
        // Meus números na temporada (#33; srv/lib/rankings.js)
        virtual null as seasonGoals    : Integer,
        virtual null as seasonAssists  : Integer,
        virtual null as seasonGames    : Integer,
        virtual null as scorerPosition : Integer, // posição na artilharia; nulo = sem gol
        virtual null as positionNote   : String(1000), // jogos em que a posição nova não valeu (#45)
    };

    // Regras que o jogador vê na tela (#11; seção 7.0): "confirmação até 16h",
    // "você pode levar até 2 convidados". Só leitura e só o que interessa a ele:
    // nada de segurança, PIX (vem na cobrança) ou parâmetros internos do sorteio.
    @readonly
    entity PublicSettings as projection on futebol.Settings {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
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
        termsVersion
    };

    // Agenda (#15; seções 5.2 e 6.4): uma linha por evento para o qual o jogador
    // foi chamado (a presença nasce no publicar), com os dados do evento.
    // Os campos virtuais dizem o que ele pode fazer agora e, se não pode, por quê.
    @restrict: [{ grant: ['READ', 'confirm', 'decline', 'selfCheckIn'], where: 'player_ID = $user' }]
    entity MyEvents as projection on futebol.Attendances {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            player.ID                  as player_ID,
            event.ID                   as eventId,
            event.title                as title,
            event.eventType.name       as eventTypeName,
            event.eventType.category   as eventCategory,
            event.eventType.icon       as eventTypeIcon,
            event.eventType.color      as eventTypeColor,
            (event.coverMimeType is not null) as hasCover : Boolean, // imagem em /events/:id/cover (#25)
            event.linkedGame.ID        as linkedGameId,
            event.teamsPublished       as teamsPublished, // mostra os times (#31)
            // Cobrança do evento social (#26): modo, faixa escolhida e o resumo do valor.
            event.chargeMode           as chargeMode,
            event.splitAmount          as splitAmount,
            priceTier.ID               as priceTier_ID,
            priceTier.description      as priceTierName,
            virtual null as priceInfo            : String(300),
            event.eventDate            as eventDate,
            event.startTime            as startTime,
            event.endTime              as endTime,
            event.location             as location,
            event.description          as description,
            event.status               as eventStatus,
            event.confirmationDeadline as confirmationDeadline,
            event.outfieldSlots        as outfieldSlots,
            event.goalkeeperSlots      as goalkeeperSlots,
            event.slots                as slots,
            status,
            position,
            waitlistPosition,
            respondedAt,
            virtual null as status_text          : String(60),
            virtual null as eventStatus_text     : String(60),
            virtual null as position_text        : String(60),
            virtual null as statusCriticality    : Integer,
            virtual null as confirmedCount       : Integer,
            virtual null as outfieldConfirmed    : Integer,
            virtual null as goalkeeperConfirmed  : Integer,
            virtual null as totalSlots           : Integer,
            virtual null as spotsLeft            : Integer,
            virtual null as slotsPercent         : Integer,
            virtual null as startsAt             : Timestamp, // início no fuso do grupo, para a contagem regressiva
            virtual null as canConfirm           : Boolean,
            virtual null as confirmGoesToWaitlist : Boolean,
            virtual null as confirmHint          : String(200),
            virtual null as paymentBlocked       : Boolean, // bloqueado por pendência: mostra o link do Financeiro (#35)
            virtual null as canDecline           : Boolean,
            virtual null as declineHint          : String(200),
            // Convidados (#27): quantos ainda cabem, o motivo de não poder e as regras.
            virtual null as isGameDay            : Boolean, // mostra o botão Dia do jogo (#29)
            virtual null as guestsLeft           : Integer,
            virtual null as guestHint            : String(200),
            virtual null as guestRules           : String(300),
            virtual null as myGuests             : Integer, // os dele neste evento (confirmados ou na fila)
    } actions {
        // priceTierId (#26): faixa do evento social por pessoa; vazio = a de jogador.
        action confirm(priceTierId : UUID) returns AttendanceResult;
        action decline() returns AttendanceResult;
        // "Cheguei" (#29), na janela da configuração.
        action selfCheckIn() returns CheckInResult;
    };

    // Meus convidados (#27): os que o jogador levou, um por evento. Quem saiu
    // (DECLINED) não aparece. A cobrança deles sai no nome dele.
    @restrict: [{ grant: ['READ', 'removeGuest'], where: 'host_ID = $user' }]
    entity MyGuests as projection on futebol.Attendances {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            guest.invitedBy.ID    as host_ID,
            guest.ID              as guestId,
            guest.name            as name,
            guest.phone           as phone,
            event.ID              as eventId,
            position,
            status,
            waitlistPosition,
            priceTier.description as priceTierName,
            virtual null as status_text       : String(60),
            virtual null as position_text     : String(60),
            virtual null as statusCriticality : Integer,
    } where guest.ID is not null and status in ('CONFIRMED', 'WAITLIST') actions {
        action removeGuest() returns GuestRemoval;
    };

    // "+ Levar convidado". guestId: o mesmo convidado de outro evento (o app
    // usa no "Jogo e churrasco"); sem ele, nome e posição criam um novo.
    action addGuest(eventId : UUID, name : String(120), phone : String(20), position : String(10),
                    priceTierId : UUID, guestId : UUID) returns GuestResult;

    type GuestResult {
        attendanceId     : UUID;
        guestId          : UUID;
        status           : String(10);
        waitlistPosition : Integer;
        chargeId         : UUID; // cobrança já gerada, para ir ao pagamento
        chargeAmount     : Decimal(9, 2);
    }

    type GuestRemoval {
        status : String(10);
    }

    // Faixas de preço dos eventos (#26), para o jogador escolher ao confirmar.
    @readonly
    entity EventPrices as projection on futebol.EventPrices;

    type AttendanceResult {
        status           : String(10);
        waitlistPosition : Integer;
        promoted         : Boolean; // a desistência liberou vaga para alguém da fila
        chargeId         : UUID; // avulso confirmado: a diária, para ir direto ao pagamento (#18)
        chargeAmount     : Decimal(9, 2);
        // #25: confirmou um jogo com evento social vinculado (churrasco) ainda
        // sem resposta: o app oferece "Bora pro churrasco?" com estes dados.
        linkedAttendanceId : UUID;
        linkedTitle        : String(80);
        linkedAmount       : Decimal(9, 2); // faixa de jogador; nulo se gratuito/rateio
        linkedConfirmed    : Integer;       // quantos já confirmaram
    }

    // Financeiro (#18 e #19; seções 5.2 e 6.6): as cobranças do próprio jogador,
    // com o PIX copia e cola e o QR. O comprovante sobe por PUT
    // /charges/:id/receipt (srv/lib/receipts.js) e depois vem o informPayment.
    @restrict: [{ grant: ['READ', 'informPayment'], where: 'player_ID = $user' }]
    entity MyCharges as projection on futebol.Charges {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            player.ID              as player_ID,
            chargeType,
            referenceMonth,
            event.ID               as eventId,
            event.title            as eventTitle,
            event.eventDate        as eventDate,
            description,
            amount,
            dueDate,
            status,
            pixKey.receiverName    as pixReceiverName,
            pixKey.keyValue        as pixKeyValue,
            txid,
            pixCopyPaste,
            qrCodeUrl,
            reportedAt,
            approvedAt,
            rejectionReason,
            receiptMimeType,
            createdAt,
            virtual null as status_text       : String(60),
            virtual null as chargeType_text   : String(60),
            virtual null as statusCriticality : Integer,
            virtual null as overdue           : Boolean, // pendente com vencimento já passado
            virtual null as payable           : Boolean, // aceita comprovante e "já paguei" (pendente ou rejeitada)
            virtual null as hasReceipt        : Boolean,
    } actions {
        // PENDING/REJECTED → REPORTED e aviso aos admins (srv/lib/charges.js).
        action informPayment() returns PaymentReport;
    };

    type PaymentReport {
        status     : String(10);
        reportedAt : Timestamp;
    }

    // "Quem vai": confirmados e lista de espera dos eventos em que o jogador foi
    // chamado (filtro no player-service.js). Quem recusou ou não respondeu não aparece.
    @readonly
    entity EventAttendees as projection on futebol.Attendances {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            event.ID        as eventId,
            // Convidado (#27): o nome dele no lugar do jogador, e quem trouxe.
            coalesce(player.fullName, guest.name) as playerName : String(120),
            player.nickname as playerNickname,
            player.photoUrl as photoUrl,
            coalesce(guest.invitedBy.nickname, guest.invitedBy.fullName) as invitedBy : String(120),
            position,
            status,
            waitlistPosition,
            respondedAt,
            virtual null as status_text       : String(60),
            virtual null as position_text     : String(60),
            virtual null as statusCriticality : Integer,
    } where status in ('CONFIRMED', 'WAITLIST');

    // Dia do jogo (#29; seção 7.0.2): o jogo e o que a pessoa pode fazer nele.
    // Vê quem foi chamado, o organizador do dia e os admins (player-service.js).
    @readonly
    @cds.redirection.target: false
    entity GameDays as projection on futebol.Events {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            title,
            eventDate,
            startTime,
            location,
            status,
            teamsPublished,
            organizer.ID       as organizer_ID,
            organizer.fullName as organizerName,
            virtual null as myAttendanceId   : UUID,
            virtual null as myPresent        : Boolean,
            virtual null as myArrivalOrder   : Integer,
            virtual null as canSelfCheckIn   : Boolean,
            virtual null as selfCheckInHint  : String(200),
            virtual null as canCheckIn       : Boolean, // marca Chegou / Faltou dos outros
            virtual null as canDraw          : Boolean, // quem pode sortear (#30)
            virtual null as presentCount     : Integer,
            virtual null as confirmedCount   : Integer,
            // Sorteio (#31): o aviso de sorteio refeito ou alterado é para todos.
            virtual null as drawCount        : Integer,
            virtual null as drawNotice       : String(300),
            virtual null as balancePct       : Decimal(5, 2),
    } where eventType.category = 'MATCH' and status <> 'DRAFT';

    // Lista de chegada. Quem não organiza vê só confirmados e fila, como em
    // "Quem vai"; quem organiza vê também quem não respondeu ou recusou.
    @readonly
    @cds.redirection.target: false
    entity GameDayPeople as projection on futebol.Attendances {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            event.ID        as eventId,
            player.ID       as player_ID,
            coalesce(player.nickname, player.fullName, guest.name)                as name      : String(120),
            player.photoUrl as photoUrl,
            coalesce(guest.invitedBy.nickname, guest.invitedBy.fullName)          as invitedBy : String(120),
            position,
            status,
            present,
            arrivalOrder,
            checkedInAt,
            // Antes de publicar (#31), o sorteio é rascunho e não aparece aqui.
            case when event.teamsPublished = true then team.ID end   as team_ID  : UUID,
            case when event.teamsPublished = true then team.name end as teamName : String(30),
            virtual null as status_text   : String(60),
            virtual null as position_text : String(60),
    } where event.eventType.category = 'MATCH';

    // Times do jogo (#31): depois de publicados, para quem vê o jogo; o rascunho,
    // só para quem pode sortear (srv/lib/team-draw.js, visibleTeamEvents).
    @readonly
    @cds.redirection.target: false
    entity GameDayTeams as projection on futebol.Teams {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            event.ID as eventId,
            number,
            name,
            color,
            standby,
            avgStrength,
    } where event.eventType.category = 'MATCH';

    @readonly
    @cds.redirection.target: false
    entity GameDayTeamMembers as projection on futebol.Attendances {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            event.ID  as eventId,
            team.ID   as team_ID,
            player.ID as player_ID,
            coalesce(player.nickname, player.fullName, guest.name) as name : String(120),
            player.photoUrl as photoUrl,
            position,
            rotatingGoalkeeper,
            arrivalOrder,
    } where event.eventType.category = 'MATCH' and team.ID is not null;

    // Jogadores ativos, para incluir quem apareceu sem ser chamado. Só o nome, e
    // só para quem organiza algum jogo.
    @readonly
    @cds.redirection.target: false
    entity GameDayPlayers as projection on futebol.Players {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            coalesce(nickname, fullName) as name : String(120),
            fullName,
    } where status = 'ACTIVE';

    // Ações do organizador do dia ou do admin (srv/lib/game-day.js).
    action checkIn(attendanceId : UUID, arrived : Boolean) returns CheckInResult;
    action addArrivedPlayer(eventId : UUID, playerId : UUID) returns CheckInResult;
    action addArrivedGuest(eventId : UUID, name : String(120), phone : String(20), position : String(10),
                           hostId : UUID) returns CheckInResult;
    // Times já publicados: põe o atrasado num time, sem refazer o sorteio.
    action addLatecomer(attendanceId : UUID) returns CheckInResult;

    // Sortear times (#30; srv/lib/team-draw.js): grava DrawLogs e Teams, ainda sem
    // publicar. Pode repetir até publicar; cada sorteio fica registrado.
    action drawTeams(eventId : UUID) returns DrawResult;

    // Antes de publicar, dá para trocar dois jogadores de time. Publicar trava os
    // times, mostra para todos e avisa cada um do seu.
    action swapPlayers(attendanceA : UUID, attendanceB : UUID) returns SwapResult;
    action publishTeams(eventId : UUID) returns PublishResult;

    // O jogo de hoje, para o item "Dia do jogo" do menu; vazio se não há.
    function todaysGame() returns TodaysGame;

    type SwapResult {
        balancePct : Decimal(5, 2);
    }

    type PublishResult {
        notified : Integer;
    }

    type TodaysGame {
        eventId : UUID;
    }

    type DrawResult {
        drawNumber        : Integer;       // 1º, 2º... sorteio deste jogo
        teamCount         : Integer;       // sem o time de espera
        waitingCount      : Integer;       // pessoas no time de espera
        balancePct        : Decimal(5, 2); // (maior - menor) / média da força total
        brokenConstraints : Integer;       // restrições que não deu para cumprir
    }

    type CheckInResult {
        attendanceId : UUID;
        present      : Boolean;
        arrivalOrder : Integer;
        teamId       : UUID; // só no addLatecomer
        teamName     : String(30);
    }

    // Votação (#22; seções 5.2 e 6.5). As cédulas do jogador, uma por jogo em
    // que confirmou: aberta, enviada ou encerrada. isOpen diz se ainda aceita voto.
    @readonly
    @restrict: [{ grant: 'READ', where: 'voter_ID = $user' }]
    entity MyBallots as projection on futebol.Ballots {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            voter.ID              as voter_ID,
            event.ID              as eventId,
            event.title           as title,
            event.eventDate       as eventDate,
            event.startTime       as startTime,
            event.location        as location,
            event.score           as score,
            event.votingOpenUntil as votingOpenUntil,
            event.votingClosedAt  as votingClosedAt,
            submittedAt,
            virtual null as isOpen      : Boolean,
            virtual null as blockedHint : String(200), // pendência que impede votar (#35)
    };

    // O rascunho da cédula: um colega por linha, com nota e craque editáveis
    // até o envio (srv/lib/voting.js confere dono, janela e regras).
    @restrict: [
        { grant: 'READ', where: 'voter_ID = $user' },
        { grant: 'UPDATE', to: 'Player' },
    ]
    entity BallotItems as projection on futebol.BallotItems {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            ballot.ID                as ballot_ID,
            ballot.voter.ID          as voter_ID,
            ballot.event.ID          as eventId,
            ratedPlayer.ID           as ratedPlayer_ID,
            ratedPlayer.fullName     as playerName,
            ratedPlayer.nickname     as playerNickname,
            ratedPlayer.photoUrl     as photoUrl,
            ratedPlayer.position     as position,
            rating,
            mvp,
            virtual null as position_text : String(60),
    };

    // Envia a cédula: todos avaliados, no máximo um craque; depois, só leitura.
    action submitVotes(ballotId : UUID) returns VotesResult;

    type VotesResult {
        submittedAt : Timestamp;
        votes       : Integer;
        resultsAt   : Timestamp; // quando a votação fecha e o rating sai
    }

    // Minha evolução (#46; seção 6.3): a média do próprio jogador em cada jogo com a
    // votação encerrada. Nunca quantos votaram nem quem. Enquanto ele está "em
    // avaliação", vem vazia, como o rating (srv/lib/me.js).
    @readonly
    @restrict: [{ grant: 'READ', where: 'player_ID = $user' }]
    entity MyMatchRatings as projection on futebol.GameRatings {
        group_ID, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key event_ID,
        key player_ID,
            event.title     as eventTitle,
            event.eventDate as eventDate,
            average,
    };

    // Gols e assistências (#32; seção 7.0.3; regras em srv/lib/goals.js).
    // O jogo e se dá para lançar agora. Vê quem foi chamado, o organizador e os admins.
    @readonly
    @cds.redirection.target: false
    entity PostGames as projection on futebol.Events {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            title,
            eventDate,
            startTime,
            location,
            status,
            teamsPublished,
            virtual null as canRecord      : Boolean,
            virtual null as recordHint     : String(200), // por que não dá para lançar
            virtual null as recordUntil    : Timestamp,
            virtual null as ownGoals       : Boolean, // o grupo registra gol contra
            virtual null as maxGoals       : Integer,
            virtual null as myAttendanceId : UUID,
    } where eventType.category = 'MATCH' and status in ('OPEN', 'CLOSED', 'COMPLETED');

    // Quem jogou, para escolher artilheiro e assistência.
    @readonly
    @cds.redirection.target: false
    entity PostGamePeople as projection on futebol.Attendances {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            event.ID  as eventId,
            player.ID as player_ID,
            coalesce(player.nickname, player.fullName, guest.name)        as name      : String(120),
            player.photoUrl as photoUrl,
            coalesce(guest.invitedBy.nickname, guest.invitedBy.fullName)  as invitedBy : String(120),
            case when event.teamsPublished = true then team.ID end        as team_ID   : UUID,
            case when event.teamsPublished = true then team.name end      as teamName  : String(30),
            virtual null as canRecordFor : Boolean,
    } where event.eventType.category = 'MATCH' and status = 'CONFIRMED' and (present is null or present = true);

    // Os lançamentos do jogo. scorer_ID e assistant_ID são presenças (PostGamePeople).
    @readonly
    @cds.redirection.target: false
    entity GameGoals as projection on futebol.Goals {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            event.ID     as eventId,
            scorer.ID    as scorer_ID,
            coalesce(scorer.player.nickname, scorer.player.fullName, scorer.guest.name)          as scorerName    : String(120),
            scorer.player.photoUrl as scorerPhotoUrl,
            assistant.ID as assistant_ID,
            coalesce(assistant.player.nickname, assistant.player.fullName, assistant.guest.name) as assistantName : String(120),
            team.name    as teamName,
            ownGoal,
            status,
            needsAdmin,
            disputeReason,
            createdAt,
            virtual null as status_text       : String(60),
            virtual null as statusCriticality : Integer,
            virtual null as mine              : Boolean,
            virtual null as recordedByName    : String(120), // só quando não foi quem marcou
            virtual null as disputedByName    : String(120), // só para quem decide
            virtual null as canRemove         : Boolean,
            virtual null as canConfirm        : Boolean,
            virtual null as canDispute        : Boolean,
            virtual null as canDecide         : Boolean,
    };

    // Um gol por vez. No gol contra, scorerId diz só de que time foi: o nome não é gravado.
    action recordGoal(eventId : UUID, scorerId : UUID, assistantId : UUID, ownGoal : Boolean) returns GoalResult;
    action removeGoal(goalId : UUID);
    action confirmGoal(goalId : UUID) returns GoalResult; // colega de time, na validação TEAMMATE
    action disputeGoal(goalId : UUID, reason : String(500)) returns GoalResult;
    // Organizador do dia ou admin: o gol passa a ser o que veio aqui (status VALID ou REJECTED).
    action correctGoal(goalId : UUID, scorerId : UUID, assistantId : UUID, ownGoal : Boolean, status : String(10)) returns GoalResult;

    // O último jogo que já começou: a aba de gols abre nele.
    function lastGame() returns TodaysGame;

    type GoalResult {
        goalId     : UUID;
        status     : String(10);
        needsAdmin : Boolean;
    }

    // Pendências do grupo (#35): quem tem cobrança vencida. Vazio enquanto o
    // parâmetro showGroupPendingCharges estiver desligado (o padrão).
    @readonly
    @cds.persistence.skip
    entity GroupPendingCharges {
        key player_ID : UUID;
            name      : String(120);
            amount    : Decimal(9, 2);
            charges   : Integer;
            oldest    : Date; // vencimento mais antigo
    }

    // Rankings (#33; seção 7.0.3): uma linha por jogador no quadro escolhido,
    // calculada na leitura (srv/lib/rankings.js). Quadro, período e tipo de
    // evento são filtros por igualdade; sem eles, artilharia da temporada.
    @readonly
    @cds.persistence.skip
    entity Rankings {
        key board          : futebol.RankingBoards;
        key player_ID      : UUID;
            period         : futebol.RankingPeriods;
            eventType_ID   : UUID;
            position       : Integer;
            name           : String(120); // apelido, ou o nome
            fullName       : String(120);
            nickname       : String(40);
            photoUrl       : String(80);
            total          : Integer;       // o número do quadro
            average        : Decimal(5, 2); // por jogo
            detail         : String(40);    // "1,25 por jogo" ou "83% dos jogos"
            goals          : Integer;
            assists        : Integer;
            contributions  : Integer;
            mvpVotes       : Integer;
            games          : Integer;
            attendanceRate : Integer;
            mine           : Boolean;
            virtual period_text : String(60);
    }

    // Tipos de jogo, para o filtro dos rankings.
    @readonly
    entity MatchTypes as projection on futebol.EventTypes { key ID, name, group } where category = 'MATCH';

    // Notificações (#23; seção 6.7): os avisos do próprio jogador, gravados por
    // srv/lib/notify.js. O sino conta as não lidas ($count com isRead eq false).
    @restrict: [{ grant: ['READ', 'markAsRead'], where: 'player_ID = $user' }]
    entity MyNotifications as projection on futebol.Notifications {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            player.ID as player_ID,
            type,
            title,
            text,
            link,
            isRead,
            createdAt,
            virtual null as type_text : String(60),
    } actions {
        action markAsRead();
    };

    // Retorno sobre o app (#38): vai para o painel e as notificações dos admins.
    action sendFeedback(text : String(1000), screen : String(100));

    // Marca todas as não lidas do jogador; devolve quantas eram.
    action markAllAsRead() returns Integer;

    // Seção 4.1: o último jogo realizado (Início e votação).
    @readonly
    entity LastMatch as projection on futebol.LastMatch;

    // Dropdowns dos enums (seção 4.0; srv/lib/fixed-values.js).
    @readonly
    entity FixedValues as projection on futebol.FixedValues;
}
