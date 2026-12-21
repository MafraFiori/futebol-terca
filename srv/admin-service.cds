using { futebol } from '../db/schema';
using from './annotations/players';
using from './annotations/events';
using from './annotations/payments';
using from './annotations/cashflow';
using from './annotations/voting';
using from './annotations/notification-settings';
using from './annotations/settings';
using from './annotations/dashboard';
using from './annotations/audit';

@requires: 'Admin'
service AdminService {
    // Jogadores (#12). Nunca expõe o hash da senha. Os *_text trazem o texto
    // do enum, e attendanceRate/openAmount são calculados no READ (admin-service.js).
    entity Players as projection on futebol.Players {
        *,
        virtual null as status_text         : String(60),
        virtual null as playerType_text     : String(60),
        virtual null as position_text       : String(60),
        virtual null as fieldRole_text      : String(60),
        virtual null as statusCriticality   : Integer,
        virtual null as attendanceRate      : Integer,
        virtual null as openAmount          : Decimal(9, 2),
        virtual null as pendingInvitationUntil : Timestamp,
        // Campos da conta (#51, decisão M6): 1 só leitura, 3 editável.
        virtual null as accountFieldControl    : Integer, // e-mail, CPF e nascimento
        virtual null as personalFieldControl   : Integer, // nome, apelido e telefone
        // Da conta (#49): só leitura aqui.
        account.mustChangePassword as mustChangePassword : Boolean,
        account.lgpdAcceptedAt     as lgpdAcceptedAt     : Timestamp,
    } excluding { account }
    actions {
        // Ações do admin sobre o jogador (#13; seção 5.3). Todas gravam no AuditLog.
        action invite()           returns InvitationResult;
        action resendInvitation() returns InvitationResult;
        action resetPassword()    returns TemporaryPassword;
        action makeAdmin();
        action removeAdmin();
        action deactivate();
        action reactivate();
        action excuseAbsence() returns ExcuseResult; // abonar a última falta (#35)
    };

    type ExcuseResult {
        absences : Integer;
        title    : String(80); // jogo da falta abonada
    }

    type InvitationResult {
        email     : String;
        expiresAt : Timestamp;
        // false quando MAIL_PROVIDER=console: o admin repassa o link por outro meio
        emailSent : Boolean;
        link      : String;
    }

    // Senha temporária: aparece uma única vez para o admin; o banco guarda só o hash.
    type TemporaryPassword {
        password    : String;
        // Conta também em outro grupo (#51): sem senha temporária; o link de
        // criar senha nova foi para este e-mail.
        resetSentTo : String;
    }

    // Eventos (#14; seção 5.3). Status muda só pelas actions; ao criar, os
    // valores vigentes da Central de Configurações são copiados (admin-service.js).
    entity Events as projection on futebol.Events {
        *,
        eventType.name     as eventTypeName,
        eventType.category as eventCategory,
        eventType.icon     as eventTypeIcon,
        eventType.color    as eventTypeColor,
        pixKey.description as pixKeyDescription,
        linkedGame.title   as linkedGameTitle,
        organizer.fullName as organizerName, // organizador do dia (#29)
        // A imagem vai pela rota /events/:id/cover (srv/lib/event-cover.js).
        (coverMimeType is not null) as hasCover : Boolean,
        virtual null as status_text       : String(60),
        virtual null as chargeMode_text   : String(60),
        virtual null as paymentTiming_text : String(60),
        virtual null as statusCriticality : Integer,
        virtual null as confirmedCount    : Integer,
        virtual null as waitlistCount     : Integer,
        virtual null as ballotsTotal      : Integer, // votação (#22): cédulas criadas
        virtual null as ballotsSubmitted  : Integer, // e já enviadas
        // Prestação de contas (#28): arrecadado x custo real (srv/lib/accountability.js).
        virtual null as accountIncome      : Decimal(11, 2), // cobranças aprovadas
        virtual null as accountReceivable  : Decimal(11, 2), // cobranças em aberto
        virtual null as accountExpenses    : Decimal(11, 2), // despesas do caixa ligadas ao evento
        virtual null as accountBalance     : Decimal(11, 2), // arrecadado − custo real
        virtual null as accountProjected   : Decimal(11, 2), // o mesmo, se todos pagarem
        virtual null as accountPaid        : Integer,
        virtual null as accountOpen        : Integer,
        virtual null as accountResult      : String(80), // "Sobra de R$ 20,00" / "Falta R$ 30,00"
        virtual null as accountCriticality : Integer,
        virtual null as accountAvailable   : String(200), // pagamento antes (#39): quanto já dá para gastar
        virtual null as accountText        : String(2000), // resumo para compartilhar no grupo
    } excluding { cover, coverMimeType, votes } // capa: tipos e eventos sociais (#25)
    actions {
        // Devolve quantos jogadores foram chamados.
        action publish() returns Integer;
        action cancel(reason : String(200));
        // Votação (#22): abrir marca o jogo como realizado e cria as cédulas;
        // encerrar descarta o que não foi enviado e recalcula os ratings.
        action openVoting()  returns VotingResult;
        action closeVoting() returns VotingResult;
        // #25: copia como rascunho para outra data; devolve o ID do evento novo.
        action duplicate(eventDate : Date)            returns String;
        // #25: evento social vinculado a este jogo (ex.: churrasco); devolve o ID.
        action createLinkedEvent(eventTypeId : UUID)  returns String;
        // #26: ninguém mais confirma; no rateio, calcula o valor e gera as cobranças.
        action closeList()                            returns CloseResult;
        // #39: pagamento depois do evento: divide o custo real (vazio = despesas lançadas).
        action splitCosts(totalCost : Decimal(9, 2))  returns SplitResult;
        // #27: convidado ou avulso sem login; hostId = responsável pela
        // cobrança (vazio = sem cobrança). Entra se há vaga, senão na fila.
        action addParticipant(name : String(120), phone : String(20), position : String(10),
                              hostId : UUID, priceTierId : UUID) returns GuestResult;
        // #29: organizador do dia (só jogo); playerId vazio tira.
        action setOrganizer(playerId : UUID);
    };

    type CloseResult {
        payers      : Integer; // confirmados que pagam o rateio
        splitAmount : Decimal(9, 2);
        charges     : Integer; // cobranças geradas
        promoted    : Integer; // da fila para as vagas que sobraram (#27)
    }

    type SplitResult {
        payers      : Integer;
        totalCost   : Decimal(9, 2);
        splitAmount : Decimal(9, 2);
        charges     : Integer;
    }

    type GuestResult {
        attendanceId     : UUID;
        guestId          : UUID;
        status           : String(10);
        waitlistPosition : Integer;
        chargeId         : UUID;
        chargeAmount     : Decimal(9, 2);
    }

    type VotingResult {
        voters    : Integer; // cédulas (jogadores confirmados)
        submitted : Integer; // enviadas (no encerramento)
        openUntil : Timestamp;
    }

    // Notas da partida (#22): só agregados, nunca quem votou em quem.
    @readonly
    entity EventRatings as projection on futebol.GameRatings {
        *,
        player.fullName as playerName,
        player.nickname as playerNickname,
    };

    // Rating de cada jogador pela média das médias (seção 4.1).
    @readonly
    entity PlayerRatings as projection on futebol.PlayerRatings;

    // Presenças do evento: o admin acompanha aqui; quem confirma é o jogador (#15).
    // Convidados (#27): o nome e quem trouxe (responsável pela cobrança).
    @readonly
    entity Attendances as projection on futebol.Attendances {
        *,
        player.fullName            as playerName,
        player.nickname            as playerNickname,
        player.photoUrl            as photoUrl,
        guest.name                 as guestName,
        guest.invitedBy.fullName   as hostName,
        priceTier.description      as priceTierName,
        virtual null as participantName   : String(160), // jogador, ou "convidado (de Fulano)"
        virtual null as isGuest           : Boolean,
        virtual null as status_text       : String(60),
        virtual null as position_text     : String(60),
        virtual null as statusCriticality : Integer,
    } actions {
        // Tira o convidado do evento: a vaga vai para a fila.
        action removeGuest() returns GuestRemoval;
    };

    type GuestRemoval {
        status : String(10);
    }

    // Tipos de evento (#25; seção 7.0.1): cadastro em Configurações → Tipos de
    // evento, com as faixas de preço padrão. Tipo já usado não se apaga: desativa
    // (srv/lib/event-types.js).
    entity EventTypes as projection on futebol.EventTypes {
        *,
        virtual null as category_text          : String(60),
        virtual null as defaultChargeMode_text : String(60),
        virtual null as defaultPaymentTiming_text : String(60),
    };

    entity EventTypePrices as projection on futebol.EventTypePrices;

    // Faixas de preço do evento (copiadas do tipo ao criar; editáveis no evento).
    entity EventPrices as projection on futebol.EventPrices;

    // Assistente Novo evento (#25): os padrões que o servidor gravaria para o tipo
    // nessa data (horário, local, vagas, prazos, PIX...). Não grava nada.
    function eventDefaults(eventTypeId : UUID, eventDate : Date, startTime : Time,
                           paymentTiming : String(10)) returns EventDefaults;

    type EventDefaults {
        eventType_ID         : UUID;
        category             : String(10);
        title                : String(80);
        startTime            : Time;
        endTime              : Time;
        location             : String(120);
        chargeMode           : String(12);
        paymentTiming        : String(10);
        outfieldSlots        : Integer;
        goalkeeperSlots      : Integer;
        slots                : Integer;
        maxGuests            : Integer;
        pixKey_ID            : UUID;
        allowGuests          : Boolean;
        limitSlots           : Boolean;
        confirmationDeadline : Timestamp;
        paymentDeadline      : Date;
    }

    // Chaves PIX (#21; seção 3.5). A chave é conferida conforme o tipo e gravada
    // no formato do DICT; em uso, não se apaga: desativa (srv/lib/cashflow.js).
    entity PixKeys as projection on futebol.PixKeys {
        *,
        virtual null as keyType_text : String(60),
    };

    // Caixa do grupo (#21; seção 7.1). O anexo (nota, recibo) não sai aqui: vai
    // e volta por PUT/GET /expenses/:id/attachment, como o comprovante.
    entity Expenses as projection on futebol.Expenses {
        *,
        event.title  as eventTitle,
        virtual null as category_text : String(60),
        virtual null as hasAttachment : Boolean,
    } excluding { attachment };

    // Entradas (cobranças aprovadas) e saídas (despesas) por mês e evento:
    // gráfico e filtro do Caixa. Agregável: o SmartChart soma por mês.
    @readonly
    entity CashflowEntries as projection on futebol.CashflowEntries {
        *,
        event.title as eventTitle,
    };

    // Saldo do caixa (seção 4.1): arrecadado − despesas. Uma linha, ID = 1.
    @readonly
    entity Balance as projection on futebol.Balance;

    // Dropdowns dos enums (seção 4.0; srv/lib/fixed-values.js).
    @readonly
    entity FixedValues as projection on futebol.FixedValues;

    // Pagamentos (#20; seções 5.3, 7.1 e 7.2). Criar = cobrança avulsa (o PIX é
    // gerado na hora); editar e excluir, não: cancela e cria outra. O comprovante
    // não sai aqui: o app abre GET /charges/:id/receipt (srv/lib/receipts.js).
    entity Charges as projection on futebol.Charges {
        *,
        player.fullName     as playerName,
        player.nickname     as playerNickname,
        event.title         as eventTitle,
        pixKey.description  as pixKeyDescription,
        approvedBy.fullName as approvedByName,
        virtual null as status_text       : String(60),
        virtual null as chargeType_text   : String(60),
        virtual null as statusCriticality : Integer,
        virtual null as overdue           : Boolean,
        virtual null as hasReceipt        : Boolean,
    } excluding { receipt } actions {
        // Aprovar: em análise (ou pendente/rejeitada, se pagou por fora) → aprovada.
        action approve()                     returns String;
        // Só pagamento informado; o motivo aparece para o jogador.
        action reject(reason : String(200))  returns String;
        action cancel(reason : String(200))  returns String;
    };

    // Mensalidades (#18): uma por mensalista ativo na competência (AAAA-MM).
    // Rodar de novo não duplica. O botão fica na tela de Pagamentos (#20) e o
    // job do dia configurado chama a mesma função (#36).
    action generateMonthlyFees(referenceMonth : String(7)) returns MonthlyFeesResult;

    type MonthlyFeesResult {
        referenceMonth : String(7);
        created        : Integer; // cobranças novas
        skipped        : Integer; // mensalistas que já tinham a da competência
    }

    // Central de Configurações (#11; tela na #34). Uma linha só (ID = 1):
    // dá para ler e editar, não para criar nem apagar.
    @Capabilities: {
        InsertRestrictions.Insertable: false,
        DeleteRestrictions.Deletable : false,
    }
    entity Settings as projection on futebol.Settings {
        *,
        monthlyFeePix.description      as monthlyFeePixName      : String(60),
        gameFeePix.description         as gameFeePixName         : String(60),
        defaultBarbecuePix.description as defaultBarbecuePixName : String(60),
        virtual null as lateFeeType_text     : String(60),
        virtual null as ratingMethod_text    : String(60),
        virtual null as ratingVisibility_text : String(60),
        virtual null as whoDraws_text        : String(60),
        virtual null as drawMode_text        : String(60),
        virtual null as leftoverPlayers_text : String(60),
        virtual null as noGoalkeeper_text    : String(60),
        virtual null as latecomerGoesTo_text : String(60),
        virtual null as whoRecordsGoals_text : String(60),
        virtual null as goalValidation_text  : String(60),
    };

    // Volta os campos de um grupo da tela (o nome do @UI.FieldGroup) ao padrão do
    // modelo. Valores em R$, chaves PIX e textos sem padrão ficam como estão.
    action restoreDefaults(groupName : String(30)) returns Integer; // campos alterados

    // Histórico das configurações (#34): uma linha por campo alterado, lida do
    // AuditLog com rótulos e valores legíveis (srv/lib/settings-screen.js).
    @readonly
    @cds.persistence.skip
    entity SettingsHistory {
        key ID        : String(80); // registro do AuditLog + campo
            changedAt : Timestamp;
            changedBy : String(120);
            parameter : String(120);
            oldValue  : String(200);
            newValue  : String(200);
    }

    // Auditoria (#44; seção 7): quem fez o quê e quando. Só leitura. O registro e os
    // detalhes em texto legível são montados no servidor (srv/lib/audit-log.js).
    @readonly
    entity AuditEntries as select from futebol.AuditLog
        mixin {
            author : Association to futebol.Players on author.ID = $projection.createdBy;
        }
        into {
            key ID,
                group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
                createdAt,
                createdBy,
                // Sem jogador por trás (jobs, comandos): foi o sistema.
                coalesce(author.fullName, 'Sistema') as authorName : String(120),
                action,
                entityName,
                entityKey,
                virtual null as action_text : String(60),
                virtual null as recordName  : String(200),
                virtual null as detailsText : LargeString, // uma informação por linha
        };

    // Quem já aparece na auditoria, para o filtro.
    @readonly
    entity AuditAuthors as select from AuditEntries distinct { key authorName, group };

    // Restrições do sorteio (#34; seção 7.0.2): pares que jogam juntos ou separados.
    entity DrawConstraints as projection on futebol.DrawConstraints {
        *,
        playerA.fullName as playerAName : String(120),
        playerB.fullName as playerBName : String(120),
        virtual null as constraintType_text : String(60),
    };

    // Painel (#24; seção 7.1). Os números do topo e o top 5 são calculados no
    // servidor (srv/lib/dashboard.js): dependem do "hoje" e do mínimo de jogos,
    // que vêm da Central de Configurações. Uma linha só, ID = 1.
    @readonly
    @cds.persistence.skip
    entity DashboardKpis {
        key ID                 : Integer;
            // Próximo jogo
            nextEventId        : UUID;
            nextEventTitle     : String(100);
            nextEventDate      : Date;
            nextEventStartTime : Time;
            nextEventLocation  : String(120);
            confirmedCount     : Integer;
            waitlistCount      : Integer;
            totalSlots         : Integer;
            slotsPercent       : Integer;
            // Pagamentos aguardando aprovação (informados)
            awaitingCount      : Integer;
            awaitingAmount     : Decimal(11, 2);
            // Inadimplência: em aberto com vencimento antes de hoje
            overdueAmount      : Decimal(11, 2);
            overdueCharges     : Integer;
            overduePlayers     : Integer;
            // Caixa e elenco
            balance            : Decimal(11, 2);
            activePlayers      : Integer;
            // Banco gratuito perto de expirar (#37); vazio = ainda longe
            dbDaysLeft         : Integer;
            dbExpiresOn        : Date;
    }

    // Top 5 do rating, só de quem já tem o mínimo de jogos avaliados.
    @readonly
    @cds.persistence.skip
    entity TopPlayers {
        key ID         : UUID;
            position   : Integer; // 1 a 5
            fullName   : String(120);
            nickname   : String(40);
            photoUrl   : String(80);
            rating     : Decimal(4, 2);
            totalGames : Integer;
    }

    // Piloto (#38): adoção do app por semana (segunda a domingo), da mais nova para
    // a mais antiga. Calculada em srv/lib/adoption.js.
    @readonly
    @cds.persistence.skip
    entity WeeklyAdoption {
        key weekStart    : Date;
            weekEnd      : Date;
            invited      : Integer; // jogadores chamados para os jogos da semana
            answered     : Integer; // responderam eles mesmos, no app
            answeredRate : Integer; // %
            payments     : Integer; // pagamentos informados na semana
            receipts     : Integer; // desses, com comprovante
            voters       : Integer; // podiam votar nos jogos da semana
            votes        : Integer;
            votesRate    : Integer; // %
            majority     : Boolean; // mais da metade respondeu pelo app
    }

    // Retorno dos jogadores sobre o app (#38). O admin só marca como resolvido.
    @Capabilities: { InsertRestrictions.Insertable: false, DeleteRestrictions.Deletable: false }
    entity Feedbacks as projection on futebol.Feedbacks {
        group, // o filtro por grupo precisa dele (srv/lib/group-scope.js)
        key ID,
            @readonly player.fullName as playerName : String(120),
            @readonly text,
            @readonly screen,
            @readonly device,
            resolved,
            @readonly createdAt,
    };

    // Fatos dos gráficos (agregáveis): presença por jogo e inadimplência por mês.
    // redirection.target false: as associações para Attendances e Charges continuam
    // indo para as entidades de verdade, não para estes recortes.
    @readonly
    @cds.redirection.target: false
    entity AttendanceFacts as projection on futebol.AttendanceFacts;

    @readonly
    @cds.redirection.target: false
    entity OpenChargeFacts as projection on futebol.OpenChargeFacts;

    // Notificações (#23; seções 3.4 e 7.0): uma regra por tipo de aviso (no app,
    // por e-mail) e um modelo de e-mail por tipo. As linhas vêm do seed: o admin
    // só edita (srv/lib/notification-settings.js).
    @Capabilities: {
        InsertRestrictions.Insertable: false,
        DeleteRestrictions.Deletable : false,
    }
    entity NotificationRules as projection on futebol.NotificationRules {
        *,
        virtual null as notificationType_text : String(60),
    };

    @Capabilities: {
        InsertRestrictions.Insertable: false,
        DeleteRestrictions.Deletable : false,
    }
    entity EmailTemplates as projection on futebol.EmailTemplates {
        *,
        virtual null as templateType_text : String(60),
    } actions {
        // Manda o modelo (com dados de exemplo) para o e-mail do próprio admin.
        action sendTest()       returns String;
        // Volta assunto, texto e botão ao padrão do app.
        action restoreDefault() returns String;
    };
}
