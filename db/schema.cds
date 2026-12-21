namespace futebol;

using {
    cuid,
    managed,
} from '@sap/cds/common';

@assert.range
type PlayerStatus : String(10) enum {
    @title: 'Convidado' INVITED;
    @title: 'Ativo' ACTIVE;
    @title: 'Inativo' INACTIVE;
}

@assert.range
type PlayerTypes  : String(10) enum {
    @title: 'Mensalista' MONTHLY;
    @title: 'Avulso' DROP_IN;
}

@assert.range
type Positions : String(10) enum {
    @title: 'Goleiro' GOALKEEPER;
    @title: 'Linha' OUTFIELD;
}

@assert.range
type FieldRoles : String(10) enum {
    @title: 'Defesa' DEFENSE;
    @title: 'Meio' MIDFIELD;
    @title: 'Ataque' ATTACK;
} // posição preferida na linha (opcional)

@assert.range
type DrawModes : String(12) enum {
    @title: 'Equilibrado' BALANCED;
    @title: 'Aleatório' RANDOM;
    @title: 'Ordem de chegada' FIRST_COME;
    @title: 'Capitães' CAPTAINS;
}

@assert.range
type GoalStatus : String(10) enum {
    @title: 'Válido' VALID;
    @title: 'Pendente' PENDING;
    @title: 'Contestado' DISPUTED;
    @title: 'Rejeitado' REJECTED;
}

@assert.range
type EventCategories : String(10) enum {
    @title: 'Jogo' MATCH;
    @title: 'Social' SOCIAL;
}

// Quando os eventos sociais são pagos (#39): antes, para comprar com o dinheiro
// arrecadado; ou depois, com o custo real dividido.
@assert.range
type PaymentTimings : String(10) enum {
    @title: 'Antes do evento' BEFORE;
    @title: 'Depois do evento' AFTER;
}

@assert.range
type ChargeModes : String(12) enum {
    @title: 'Por pessoa' PER_PERSON;
    @title: 'Rateio' SPLIT;
    @title: 'Gratuito' FREE;
}

@assert.range
type EventStatus : String(10) enum {
    @title: 'Rascunho' DRAFT;
    @title: 'Aberto' OPEN;
    @title: 'Fechado' CLOSED;
    @title: 'Realizado' COMPLETED;
    @title: 'Cancelado' CANCELLED;
}

@assert.range
type AttendanceStatus : String(10) enum {
    @title: 'Pendente' PENDING;
    @title: 'Confirmado' CONFIRMED;
    @title: 'Recusado' DECLINED;
    @title: 'Lista de espera' WAITLIST;
}

@assert.range
type ChargeTypes : String(12) enum {
    @title: 'Mensalidade' MONTHLY_FEE;
    @title: 'Diária' PER_GAME;
    @title: 'Evento' EVENT;
    @title: 'Outro' OTHER;
}

@assert.range
type ChargeStatus : String(10) enum {
    @title: 'Pendente' PENDING;
    @title: 'Em análise' REPORTED;
    @title: 'Aprovado' APPROVED;
    @title: 'Rejeitado' REJECTED;
    @title: 'Cancelado' CANCELLED;
}

@assert.range
type PixKeyTypes : String(10) enum {
    @title: 'CPF' CPF;
    @title: 'CNPJ' CNPJ;
    @title: 'E-mail' EMAIL;
    @title: 'Telefone' PHONE;
    @title: 'Aleatória' RANDOM;
}

@assert.range
type NotificationTypes : String(30) enum {
    @title: 'Convite' INVITATION;
    @title: 'Redefinição de senha' PASSWORD_RESET;
    @title: 'Novo evento' NEW_EVENT;
    @title: 'Lembrete de confirmação' CONFIRMATION_REMINDER;
    @title: 'Saiu da lista de espera' PROMOTED_FROM_WAITLIST;
    @title: 'Evento cancelado' EVENT_CANCELLED;
    @title: 'Cobrança gerada' CHARGE;
    @title: 'Pagamento para conferir' PAYMENT_REPORTED;
    @title: 'Pagamento aprovado' PAYMENT_APPROVED;
    @title: 'Pagamento rejeitado' PAYMENT_REJECTED;
    @title: 'Cobrança cancelada' CHARGE_CANCELLED;
    @title: 'Falta registrada' ABSENCE;
    @title: 'Lembrete de vencimento' PAYMENT_REMINDER;
    @title: 'Banco de dados vai expirar' DB_EXPIRING;
    @title: 'Retorno de jogador' FEEDBACK;
    @title: 'Votação aberta' VOTING_OPEN;
    @title: 'Times publicados' TEAMS_PUBLISHED;
    @title: 'Assistência registrada' ASSIST_CREDITED;
    @title: 'Gol para conferir' GOAL_REVIEW;
    @title: 'Mudança em gol seu' GOAL_UPDATED;
}

@assert.range
type ExpenseCategories : String(30) enum {
    @title: 'Quadra' COURT;
    @title: 'Bola' BALL;
    @title: 'Coletes' BIBS;
    @title: 'Churrasco' BARBECUE;
    @title: 'Outros' OTHER;
}

@assert.range
type DrawConstraintTypes : String(10) enum {
    @title: 'No mesmo time' TOGETHER;
    @title: 'Em times separados' APART;
}

// Quadros e períodos dos rankings (#33): só filtro de tela, sem coluna no banco.
@assert.range
type RankingBoards : String(15) enum {
    @title: 'Artilharia' GOALS;
    @title: 'Assistências' ASSISTS;
    @title: 'Participações em gol' CONTRIBUTIONS;
    @title: 'Craque' MVP;
    @title: 'Presença' ATTENDANCE;
}

@assert.range
type RankingPeriods : String(10) enum {
    @title: 'Temporada' SEASON;
    @title: 'Este mês' MONTH;
    @title: 'Mês passado' LAST_MONTH;
    @title: 'Este ano' YEAR;
    @title: 'Ano passado' LAST_YEAR;
    @title: 'Todos os jogos' ![ALL];
}

// Ações da auditoria (#44): o texto aparece no filtro e na tabela do admin.
// Código novo em audit() precisa entrar aqui (test/audit.test.js confere).
type AuditActions : String(40) enum {
    @title: 'Aprovou pagamento' APPROVE_PAYMENT;
    @title: 'Rejeitou pagamento' REJECT_PAYMENT;
    @title: 'Cancelou cobrança' CANCEL_CHARGE;
    @title: 'Criou cobrança avulsa' CREATE_CHARGE;
    @title: 'Gerou mensalidades' GENERATE_MONTHLY_FEES;
    @title: 'Lançou despesa' CREATE_EXPENSE;
    @title: 'Editou despesa' UPDATE_EXPENSE;
    @title: 'Apagou despesa' DELETE_EXPENSE;
    @title: 'Anexou nota da despesa' ATTACH_EXPENSE_FILE;
    @title: 'Criou chave PIX' CREATE_PIX_KEY;
    @title: 'Editou chave PIX' UPDATE_PIX_KEY;
    @title: 'Apagou chave PIX' DELETE_PIX_KEY;
    @title: 'Cadastrou jogador' CREATE_PLAYER;
    @title: 'Editou jogador' UPDATE_PLAYER;
    @title: 'Apagou jogador' DELETE_PLAYER;
    @title: 'Saiu do grupo' LEAVE_GROUP;
    @title: 'Excluiu a conta' DELETE_ACCOUNT;
    @title: 'Mudou os dados da conta' UPDATE_ACCOUNT;
    @title: 'Convidou jogador' INVITE_PLAYER;
    @title: 'Reenviou convite' RESEND_INVITATION;
    @title: 'Redefiniu senha' RESET_PASSWORD;
    @title: 'Enviou link de senha nova' SEND_PASSWORD_RESET;
    @title: 'Tornou administrador' MAKE_ADMIN;
    @title: 'Removeu administrador' REMOVE_ADMIN;
    @title: 'Inativou jogador' DEACTIVATE_PLAYER;
    @title: 'Reativou jogador' REACTIVATE_PLAYER;
    @title: 'Mudou a própria posição' CHANGE_POSITION;
    @title: 'Registrou falta' RECORD_ABSENCE;
    @title: 'Abonou falta' EXCUSE_ABSENCE;
    @title: 'Criou evento' CREATE_EVENT;
    @title: 'Editou evento' UPDATE_EVENT;
    @title: 'Excluiu rascunho de evento' DELETE_EVENT;
    @title: 'Publicou evento' PUBLISH_EVENT;
    @title: 'Cancelou evento' CANCEL_EVENT;
    @title: 'Duplicou evento' DUPLICATE_EVENT;
    @title: 'Criou evento vinculado' CREATE_LINKED_EVENT;
    @title: 'Fechou lista' CLOSE_EVENT_LIST;
    @title: 'Rateou custo' SPLIT_EVENT_COST;
    @title: 'Trocou capa do evento' SET_EVENT_COVER;
    @title: 'Removeu capa do evento' REMOVE_EVENT_COVER;
    @title: 'Adicionou participante' ADD_PARTICIPANT;
    @title: 'Removeu convidado' REMOVE_GUEST;
    @title: 'Definiu organizador' SET_ORGANIZER;
    @title: 'Marcou chegada' CHECK_IN;
    @title: 'Incluiu atrasado no time' ADD_LATECOMER;
    @title: 'Sorteou times' DRAW_TEAMS;
    @title: 'Trocou jogadores de time' SWAP_PLAYERS;
    @title: 'Publicou times' PUBLISH_TEAMS;
    @title: 'Corrigiu gol' CORRECT_GOAL;
    @title: 'Removeu gol' REMOVE_GOAL;
    @title: 'Abriu votação' OPEN_VOTING;
    @title: 'Encerrou votação' CLOSE_VOTING;
    @title: 'Criou tipo de evento' CREATE_EVENT_TYPE;
    @title: 'Editou tipo de evento' UPDATE_EVENT_TYPE;
    @title: 'Apagou tipo de evento' DELETE_EVENT_TYPE;
    @title: 'Alterou configurações' UPDATE_SETTINGS;
    @title: 'Alterou regra de aviso' UPDATE_NOTIFICATION_RULE;
    @title: 'Editou modelo de e-mail' UPDATE_EMAIL_TEMPLATE;
    @title: 'Restaurou modelo de e-mail' RESTORE_EMAIL_TEMPLATE;
}

// Lista de valores dos enums para os smart controls (seção 4.0). Não tem
// tabela: srv/lib/fixed-values.js monta as linhas a partir do próprio modelo.
// list = nome do tipo (ex.: PlayerStatus) ou Entidade.campo para enum direto no campo.
@cds.persistence.skip
entity FixedValues {
    key list : String(60);
    key code : String(40);
        text : String(60);
}

// ---------- Grupos (multi-grupo, seção 11) ----------
@assert.range
type GroupStatus : String(10) enum {
    @title: 'Ativo' ACTIVE;
    @title: 'Excluído' DELETED;
}

// Um grupo de futebol. Tudo o que é do grupo (jogadores, eventos, caixa...)
// tem a associação `group` (aspect grouped) e é filtrado pelo grupo atual na
// camada de banco (srv/lib/group-scope.js): nenhuma consulta precisa filtrar à mão.
entity Groups : cuid, managed {
    name    : String(60) not null;
    status  : GroupStatus default 'ACTIVE';
    owner   : Association to Accounts; // quem criou pelo app (#50); vazio nos grupos do seed
}

// @cds.api.ignore: o grupo nunca aparece na API (OData). Quem decide o grupo é
// a sessão, e o cliente não tem como mandar outro.
aspect grouped {
    group : Association to Groups not null @cds.api.ignore;
}

// Dados do app, sem grupo (seção 11.2). Uma linha só (ID = 1), criada pelo seed.
@cds.singleton
entity SystemInfo {
    key ID          : Integer default 1;
        dbCreatedAt : Date; // Postgres free do Render expira 30 dias depois (#37)
}

// Conta de login (multi-grupo, #49; seção 11.2): uma por pessoa, em quantos
// grupos ela estiver. Sem grupo: nunca é filtrada pelo group-scope. Os dados
// pessoais daqui têm uma cópia de leitura em cada Players da conta (decisão M4).
@assert.unique: {
    email: [email],
    cpf  : [cpf],
}
entity Accounts : cuid, managed {
    fullName           : String(120) not null;
    nickname           : String(40);
    email              : String(120) not null; // unique
    cpf                : String(11) not null; // unique
    birthDate          : Date not null;
    phone              : String(20);
    photo              : LargeBinary @Core.MediaType: photoMimeType;
    photoMimeType      : String      @Core.IsMediaType;
    passwordHash       : String(100) @Core.Computed; // nunca exposto
    mustChangePassword : Boolean default false;
    loginAttempts      : Integer default 0;
    lockedUntil        : Timestamp;
    sessionsValidAfter : Timestamp; // sessões (JWT) emitidas antes disso não valem mais (senha redefinida)
    lgpdAcceptedAt     : Timestamp; // termos do app
    emailVerifiedAt    : Timestamp; // cadastro próprio (#50): o e-mail foi confirmado pelo link
    deletedAt          : Timestamp; // conta excluída pela pessoa (#54): dados anonimizados
    lastGroup          : Association to Groups; // o grupo que abre no próximo login
    members            : Association to many Players
                             on members.account = $self;
}

// O jogador dentro de um grupo (o membro). Nome, e-mail, CPF, nascimento,
// telefone e foto são cópia da conta (srv/lib/accounts.js mantém igual); o
// convidado que ainda não aceitou não tem conta, e a cópia é o que o admin digitou.
// E-mail e CPF únicos no grupo; o AdminService confere antes, com mensagem amigável.
@assert.unique: {
    email: [group, email],
    cpf  : [group, cpf],
    account: [group, account],
}
entity Players : cuid, managed, grouped {
    account              : Association to Accounts; // vazio até aceitar o convite
    fullName             : String(120) not null;
    nickname             : String(40);
    email                : String(120) not null; // unique
    cpf                  : String(11) not null; // unique, validado (dígitos verificadores)
    birthDate            : Date not null;
    phone                : String(20);
    photoUrl             : String(80)    @Core.Computed; // endereço da foto (que fica na conta), novo a cada troca (srv/lib/profile.js); vazio = sem foto
    position             : Positions;
    fieldRole            : FieldRoles; // preferida: defesa, meio, ataque (opcional)
    initialRating        : Decimal(3, 2); // força inicial do novato, definida pelo admin
    playerType           : PlayerTypes default 'MONTHLY';
    status               : PlayerStatus default 'INVITED';
    isAdmin              : Boolean default false;
    rating               : Decimal(3, 2) @Core.Computed; // média calculada (seção 5.4)
    absences             : Integer       @Core.Computed; // usado só se trackAbsences = true
    suspendedUntil       : Date; // usado só se suspendForAbsences = true
    acceptedTermsVersion : Integer;
    totalGames           : Integer       @Core.Computed;
    attendances          : Association to many Attendances
                               on attendances.player = $self;
    charges              : Association to many Charges
                               on charges.player = $self;
}

entity Invitations : cuid, managed, grouped {
    player     : Association to Players;
    tokenHash  : String(100);
    expiresAt  : Timestamp;
    acceptedAt : Timestamp;
}

// Confirmação do e-mail de quem se cadastrou sozinho (#50; seção 11.5). Sem
// confirmar, a conta não entra: ninguém ocupa o e-mail de outra pessoa.
entity EmailVerifications : cuid {
    account   : Association to Accounts;
    newEmail  : String(120); // troca de e-mail pelo perfil (#55); vazio = cadastro (#50)
    tokenHash : String(100);
    expiresAt : Timestamp;
    usedAt    : Timestamp;
}

entity PasswordResets : cuid { // da conta, não do grupo
    account   : Association to Accounts;
    tokenHash : String(100);
    expiresAt : Timestamp;
    usedAt    : Timestamp;
}

// ---------- Configuração ----------

entity PixKeys : cuid, managed, grouped {
    description  : String(60);
    keyType      : PixKeyTypes;
    keyValue     : String(77);
    receiverName : String(25); // limite do BR Code
    city         : String(15); // limite do BR Code
    active       : Boolean default true;
}

// Central de Configurações (seção 7.0). Uma única linha (ID = 1), criada pelo
// srv/lib/seed.js. Os padrões da tabela da seção 7.0 ficam como `default` no
// próprio campo. Campo com `default` nunca fica vazio: o seed preenche o que
// faltar e o AdminService recusa gravar null nele ("Restaurar padrões" grava o
// padrão). Campo sem `default` (ex.: valores em R$, "a definir") pode ser vazio.
// Leitura nos handlers: settings.get('<campo>') (srv/lib/settings.js).
// Uma linha por grupo (multi-grupo, seção 11.2), lida sempre pelo grupo atual.
@cds.singleton // para o app: uma única linha (a do grupo); campos agrupados por @UI.FieldGroup (ver seção 7.0)
entity Settings : managed {
    key group                       : Association to Groups @cds.api.ignore;
    key ID                          : Integer default 1; // na API, a chave continua Settings(1)
        // Geral
        groupName                   : String(60)    default 'Futebol de Terça';
        logo                        : LargeBinary @Core.MediaType: logoMimeType;
        logoMimeType                : String      @Core.IsMediaType;
        @assert.format: '^#[0-9A-Fa-f]{6}$'
        accentColor                 : String(7)     default '#1B8A3A';
        @assert.range: [1, 7] // 1 = segunda ... 7 = domingo (ISO 8601)
        defaultWeekday              : Integer       default 2;
        defaultTime                 : Time          default '20:00:00';
        // Fuso do grupo: o servidor roda em UTC, e prazos ("4 h antes do jogo")
        // são calculados a partir da data e da hora locais (srv/lib/time.js).
        timeZone                    : String(40)    default 'America/Sao_Paulo';
        @assert.range: [15, 300]
        durationMin                 : Integer       default 60;
        defaultLocation             : String(120);
        // Tipos de evento
        groupedCharges              : Boolean       default true; // uma cobrança com o total do jogador + convidados
        // Agenda automática
        autoSchedule                : Boolean       default true;
        @assert.range: [1, 8]
        weeksAhead                  : Integer       default 2;
        autoPublish                 : Boolean       default true;
        barbecueWithGame            : Boolean       default false;
        // Presença
        @assert.range: [0, 100]
        defaultOutfieldSlots        : Integer       default 14;
        @assert.range: [0, 10]
        defaultGoalkeeperSlots      : Integer       default 2;
        @assert.range: [0, 168]
        confirmationDeadlineHours   : Integer       default 4;
        allowConfirmAfterDeadline   : Boolean       default true;
        autoWaitlist                : Boolean       default true;
        allowWithdrawAfterDeadline  : Boolean       default true;
        allowBarbecueOnly           : Boolean       default true;
        suggestBarbecue             : Boolean       default true;
        // Convidados
        guestsInGames               : Boolean       default true;
        guestsInBarbecue            : Boolean       default true;
        @assert.range: [0, 20]
        maxGuestsPerPlayer          : Integer       default 2;
        guestsOnlyAfterDeadline     : Boolean       default true;
        @assert.range: [0, _]
        guestGameFee                : Decimal(9, 2); // vazio = igual à diária do avulso
        @assert.range: [0, _]
        guestBarbecueFee            : Decimal(9, 2); // vazio = igual ao churrasco padrão
        chargeHost                  : Boolean       default true;
        // Financeiro (valores "a definir": começam vazios)
        @assert.range: [0, _]
        monthlyFee                  : Decimal(9, 2);
        @assert.range: [0, _]
        dropInGameFee               : Decimal(9, 2);
        @assert.range: [0, _]
        defaultBarbecueFee          : Decimal(9, 2);
        @assert.range: [1, 28]
        dueDay                      : Integer       default 10;
        autoGenerateMonthlyFees     : Boolean       default true;
        @assert.range: [1, 28]
        monthlyFeeGenerationDay     : Integer       default 1;
        @assert.range: [0, 60]
        paymentDeadlineDays         : Integer       default 3;
        monthlyFeePix               : Association to PixKeys;
        gameFeePix                  : Association to PixKeys;
        defaultBarbecuePix          : Association to PixKeys;
        requireReceipt              : Boolean       default true;
        @assert.range: [1, 60]
        receiptRetentionMonths      : Integer       default 6;
        // Inadimplência (bloqueio/multa desligados por padrão)
        dueReminders                : Boolean       default true;
        @assert.range: [0, 30]
        remindDaysBefore            : Integer       default 2;
        @assert.range: [1, 30]
        remindEveryDaysAfter        : Integer       default 3;
        blockDelinquent             : Boolean       default false;
        @assert.range: [0, 120]
        blockGraceDays              : Integer       default 15;
        @assert.range: [0.01, _]
        blockMinAmount              : Decimal(9, 2) default 0.01;
        blockBarbecue               : Boolean       default false;
        blockVoting                 : Boolean       default false;
        lateFee                     : Boolean       default false;
        @assert.range
        lateFeeType                 : String(1) enum {
            @title: 'Percentual (%)' PERCENT = 'P';
            @title: 'Valor fixo (R$)' FIXED   = 'F';
        };
        @assert.range: [0, _]
        lateFeeAmount               : Decimal(9, 2);
        @readonly
        lateFeeSince                : Date; // dia em que a multa foi ligada: vencimento anterior não é multado
        showGroupPendingCharges     : Boolean       default false;
        // Faltas
        trackAbsences               : Boolean       default false;
        @assert.range: [0, 168]
        withdrawWithoutAbsenceHours : Integer       default 4;
        absenceFee                  : Boolean       default false;
        @assert.range: [0, _]
        absenceFeeAmount            : Decimal(9, 2);
        suspendForAbsences          : Boolean       default false;
        @assert.range: [1, 20]
        absencesToSuspend           : Integer       default 3;
        @assert.range: [1, 20]
        suspensionGames             : Integer       default 1;
        // Votação
        votingEnabled               : Boolean       default true;
        @assert.range: [0, 168]
        openVotingHoursAfter        : Integer       default 2;
        @assert.range: [1, 336]
        votingWindowHours           : Integer       default 48;
        anonymousVotes              : Boolean       default true;
        mvpEnabled                  : Boolean       default true;
        @assert.range: [0, 100]
        minGamesForRating           : Integer       default 3;
        @assert.range
        ratingMethod                : String(10) enum {
            @title: 'Média das médias dos jogos' GAME_AVG;
            @title: 'Média de todas as notas' SIMPLE;
            @title: 'Média dos últimos jogos' LAST_N;
        } default 'GAME_AVG';
        @assert.range: [1, 200]
        lastNGames                  : Integer; // usado só com ratingMethod = LAST_N
        @assert.range
        ratingVisibility            : String(10) enum {
            @title: 'Todos veem' ![ALL];
            @title: 'Cada um vê o seu' OWN;
        } default 'ALL';
        // Dia do jogo / sorteio de times
        @assert.range
        whoDraws                    : String(12) enum {
            @title: 'Só administradores' ADMIN;     // só admins
            @title: 'Administradores e organizador do dia' ORGANIZER; // admins + organizador do dia
            @title: 'Qualquer confirmado' CONFIRMED; // qualquer confirmado
        } default 'ORGANIZER';
        selfCheckin                 : Boolean       default true;
        @assert.range: [0, 240]
        checkinMinBefore            : Integer       default 30;
        @assert.range: [0, 240]
        checkinMinAfter             : Integer       default 30;
        drawMode                    : DrawModes     default 'BALANCED';
        @assert.range: [1, 11]
        outfieldPlayersPerTeam      : Integer       default 6;
        @assert.range: [0, 1]
        goalkeepersPerTeam          : Integer       default 1;
        autoTeamCount               : Boolean       default true;
        @assert.range: [2, 10]
        fixedTeamCount              : Integer; // usado só com autoTeamCount desligado
        @assert.range
        leftoverPlayers             : String(12) enum {
            @title: 'Formam o time de espera' WAIT_TEAM;
            @title: 'São distribuídos nos times' DISTRIBUTE;
        } default 'WAIT_TEAM';
        @assert.range
        noGoalkeeper                : String(12) enum {
            @title: 'Rodízio no gol' ROTATION;
            @title: 'Joga sem goleiro' NONE;
        } default 'ROTATION';
        bibColors                   : String(200)   default 'Laranja,Verde,Sem colete'; // separadas por vírgula
        @assert.range: [1, 5]
        defaultNewcomerRating       : Decimal(3, 2) default 3.0;
        @assert.range: [1, 100]
        strengthLastNGames          : Integer       default 10;
        @assert.range: [0, 1]
        statsWeight                 : Decimal(3, 2) default 0;
        balancePositions            : Boolean       default true;
        avoidRepeatPairs            : Boolean       default true;
        @assert.range: [1, 20]
        pairMemoryGames             : Integer       default 3;
        @assert.range: [1, 5000]
        drawSolutions               : Integer       default 300;
        @assert.range: [0, 100]
        drawTolerancePct            : Decimal(5, 2) default 3;
        @assert.range
        latecomerGoesTo             : String(12) enum {
            @title: 'Time de espera' WAITLIST;
            @title: 'Time mais fraco' WEAKEST;
        } default 'WAITLIST';
        // Artilharia e assistências
        statsEnabled                : Boolean       default true;
        @assert.range
        whoRecordsGoals             : String(12) enum {
            @title: 'Só o próprio jogador' SELF;
            @title: 'Qualquer participante do jogo' PARTICIPANTS;
            @title: 'Só organizador e administradores' ORGANIZER;
        } default 'SELF';
        @assert.range
        goalValidation              : String(12) enum {
            @title: 'Vale na hora, com contestação' AUTOMATIC;
            @title: 'Um colega de time confirma' TEAMMATE;
            @title: 'Um administrador aprova' ADMIN;
        } default 'AUTOMATIC';
        @assert.range: [1, 168]
        disputeHours                : Integer       default 24;
        @assert.range: [1, 50]
        maxGoalsPerGame             : Integer       default 15;
        trackOwnGoals               : Boolean       default false;
        trackMatches                : Boolean       default false;
        seasonStart                 : Date; // vazio = 1º de janeiro do ano corrente
        rankingTiebreaker           : String(30)    default 'FEWER_GAMES,MORE_ASSISTS'; // critérios em ordem
        // Notificações
        @assert.range: [1, 168]
        confirmationReminderHours   : Integer       default 24;
        quietHoursStart             : Time          default '23:00:00';
        quietHoursEnd               : Time          default '07:00:00';
        // Segurança (o login é da conta e as regras dele são do app: srv/lib/account-policy.js)
        @assert.range: [1, 30]
        inviteValidityDays          : Integer       default 7;
        // Privacidade
        termsText                   : LargeString;
        @assert.range: [1, _]
        termsVersion                : Integer       default 1;
        requireReacceptance         : Boolean       default true;
}

// Matriz tipo de aviso x canal (#23; seção 3.4). Uma linha por tipo, criada
// pelo seed (srv/lib/seed.js); o admin só liga e desliga os canais.
entity NotificationRules : managed {
    key group            : Association to Groups @cds.api.ignore;
    key notificationType : NotificationTypes;
        inApp            : Boolean default true;
        email            : Boolean default false;
}

// Modelo de e-mail por tipo de aviso (#23). O corpo é texto simples: parágrafos
// separados por linha em branco, com variáveis {{nome}}, {{data}}, {{valor}},
// {{link}}... (srv/lib/mail-templates.js). O layout (cores, botão) é do app.
entity EmailTemplates : managed {
    key group        : Association to Groups @cds.api.ignore;
    key templateType : NotificationTypes;
        subject      : String(150) not null;
        body         : LargeString not null;
        buttonText   : String(40);
}

// Fila de e-mails dos avisos (#23): o envio sai da transação (não atrasa nem
// desfaz a ação), respeita o horário silencioso (sendAfter) e tenta de novo
// se o provedor falhar. Convite e senha não passam por aqui: o link tem token.
entity EmailOutbox : cuid, managed {
    notificationType : NotificationTypes;
    recipient        : String(120) not null;
    subject          : String(150) not null;
    html             : LargeString not null;
    sendAfter        : Timestamp not null; // falhou? volta para a fila mais tarde
    sentAt           : Timestamp;
    attempts         : Integer default 0;
    lastError        : String(300);
}

// ---------- Eventos ----------
// Tipos de evento cadastráveis pelo admin (seção 7.0.1)
entity EventTypes : cuid, managed, grouped {
    name                      : String(60) not null; // "Jogo de terça", "Churrasco", "Confraternização de fim de ano"
    category                  : EventCategories not null; // MATCH tem vagas linha/goleiro e votação
    icon                      : String(40); // sap-icon://...
    color                     : String(7);
    defaultChargeMode         : ChargeModes default 'PER_PERSON';
    defaultPaymentTiming      : PaymentTimings; // só evento social (#39)
    defaultPixKey             : Association to PixKeys;
    allowGuests               : Boolean default true;
    defaultMaxGuests          : Integer;
    limitSlots                : Boolean default false;
    defaultSlots              : Integer;
    confirmationDeadlineHours : Integer;
    paymentDeadlineDays       : Integer;
    active                    : Boolean default true;
    defaultPrices             : Composition of many EventTypePrices
                                    on defaultPrices.eventType = $self;
}

entity EventTypePrices : cuid, grouped { // faixas padrão do tipo
    eventType   : Association to EventTypes;
    description : String(40); // Jogador, Convidado, Criança até 12...
    amount      : Decimal(9, 2);
    forGuest    : Boolean default false;
    sortOrder   : Integer;
}

entity Events : cuid, managed, grouped {
    eventType            : Association to EventTypes not null;
    title                : String(80);
    description          : String(1000);
    cover                : LargeBinary   @Core.MediaType: coverMimeType;
    coverMimeType        : String        @Core.IsMediaType;
    eventDate            : Date not null;
    startTime            : Time;
    endTime              : Time;
    location             : String(120);
    status               : EventStatus default 'DRAFT';
    outfieldSlots        : Integer;
    goalkeeperSlots      : Integer;
    confirmationDeadline : Timestamp;
    slots                : Integer; // eventos sociais com limite (opcional)
    chargeMode           : ChargeModes; // copiado do tipo, editável
    paymentTiming        : PaymentTimings; // pagar antes ou depois (#39); vazio em jogo
    totalCost            : Decimal(9, 2); // usado no SPLIT
    splitAmount          : Decimal(9, 2) @Core.Computed; // calculado ao fechar a lista
    pixKey               : Association to PixKeys; // chave do evento (copiada do tipo)
    paymentDeadline      : Date;
    maxGuests            : Integer;
    audience             : String(12) default 'ALL'; // ALL, MONTHLY, SELECTED
    organizer            : Association to Players; // organizador do dia (check-in e sorteio)
    teamsPublished       : Boolean default false;
    linkedGame           : Association to Events; // vínculo opcional com o jogo do dia
    linkedEvents         : Association to many Events
                               on linkedEvents.linkedGame = $self;
    prices               : Composition of many EventPrices
                               on prices.event = $self;
    votingOpenUntil      : Timestamp;
    reminderSentAt       : Timestamp; // lembrete de confirmação já enviado (#36)
    deadlineHandledAt    : Timestamp; // prazo já tratado: fila promovida, lista fechada (#36)
    absencesCheckedAt    : Timestamp; // faltas deste jogo já conferidas (#35)
    votingClosedAt       : Timestamp; // encerrada: as notas entram no rating (#22)
    score                : String(20);
    notes                : String(500);
    attendances          : Composition of many Attendances
                               on attendances.event = $self;
    charges              : Association to many Charges
                               on charges.event = $self;
    votes                : Association to many Votes
                               on votes.event = $self;
}

entity Attendances : cuid, managed, grouped {
    event              : Association to Events not null;
    player             : Association to Players; // jogador cadastrado (nulo se for convidado)
    guest              : Association to Guests; // convidado (nulo se for jogador)
    status             : AttendanceStatus default 'PENDING';
    position           : Positions; // goleiro/linha (para vagas)
    waitlistPosition   : Integer; // lista de espera
    respondedAt        : Timestamp;
    answeredInApp      : Boolean; // o próprio jogador respondeu no app (adoção, #38)
    present            : Boolean; // check-in no dia (opcional, só estatística)
    arrivalOrder       : Integer; // check-in no dia
    checkedInAt        : Timestamp;
    lateWithdrawal     : Boolean; // desistiu depois do limite: conta como falta (#35)
    absence            : Boolean; // falta registrada; false = abonada (#35)
    team               : Association to Teams; // time do sorteio publicado
    rotatingGoalkeeper : Boolean default false;
    priceTier          : Association to EventPrices; // faixa escolhida ao confirmar (#26): Jogador, Convidado, Criança...
// gols/assistências: calculados a partir de Goals (srv/lib/rankings.js)
}
// unique (event, player) e (event, guest); exatamente um de player/guest preenchido

entity EventPrices : cuid, grouped { // faixas de preço do evento (copiadas do tipo, editáveis)
    event       : Association to Events;
    description : String(40);
    amount      : Decimal(9, 2);
    forGuest    : Boolean default false;
    sortOrder   : Integer;
}

// ---------- Convidados ----------
entity Guests : cuid, managed, grouped {
    name      : String(120) not null;
    phone     : String(20);
    // Responsável pela cobrança. Vazio só quando o admin inclui alguém "sem
    // cobrança" (adicionar participante, #27).
    invitedBy : Association to Players;
    position  : Positions;
}

// ---------- Dia do jogo: sorteio ----------
entity Teams : cuid, grouped {
    event         : Association to Events;
    number        : Integer; // 1, 2, 3 (3 = time de espera, se houver)
    name          : String(30); // "Time Laranja"
    color         : String(20); // cor do colete
    totalStrength : Decimal(6, 2);
    avgStrength   : Decimal(4, 2);
    standby       : Boolean default false;
    members       : Association to many Attendances
                        on members.team = $self;
}

entity DrawLogs : cuid, managed, grouped {
    event      : Association to Events;
    drawNumber : Integer; // 1º, 2º... (resorteios ficam visíveis)
    mode       : DrawModes;
    seed       : String(32);
    parameters : LargeString; // JSON com a configuração usada
    result     : LargeString; // JSON com times e forças
    balancePct : Decimal(5, 2);
    swapCount  : Integer default 0; // trocas manuais depois deste sorteio (#31)
    published  : Boolean default false;
}

entity DrawConstraints : cuid, managed, grouped { // restrições opcionais do sorteio
    playerA        : Association to Players;
    playerB        : Association to Players;
    constraintType : DrawConstraintTypes;
    active         : Boolean default true;
}

entity Matches : cuid, managed, grouped { // opcional: partidas da noite
    event  : Association to Events;
    number : Integer;
    teamA  : Association to Teams;
    teamB  : Association to Teams;
    goalsA : Integer;
    goalsB : Integer;
}

// ---------- Artilharia e assistências ----------
entity Goals : cuid, managed, grouped {
    event         : Association to Events not null;
    match         : Association to Matches; // opcional
    scorer        : Association to Attendances; // jogador ou convidado que marcou (nulo se gol contra)
    assistant     : Association to Attendances; // quem deu a assistência (opcional)
    team          : Association to Teams;
    ownGoal       : Boolean default false;
    recordedBy    : Association to Players;
    status        : GoalStatus default 'VALID';
    disputedBy    : Association to Players;
    disputeReason : String(200);
    needsAdmin    : Boolean default false; // acima do limite ou validação pelo admin (#32)
    reviewedAt    : Timestamp; // decidido: não pode mais ser contestado
    reviewedBy    : Association to Players;
}
// Rankings e médias (#33): calculados na leitura em srv/lib/rankings.js, só com gol VALID

// ---------- Financeiro ----------
entity Charges : cuid, managed, grouped {
    player          : Association to Players not null;
    chargeType      : ChargeTypes not null;
    referenceMonth  : String(7); // AAAA-MM (mensalidade)
    event           : Association to Events; // churrasco / diária
    penaltyFor      : Association to Charges; // multa por atraso desta cobrança (#35)
    attendance      : Association to Attendances; // evento social sem cobrança agrupada (#26): uma por participante
    description     : String(120);
    amount          : Decimal(9, 2) not null;
    dueDate         : Date;
    status          : ChargeStatus default 'PENDING';
    pixKey          : Association to PixKeys;
    txid            : String(25);
    pixCopyPaste    : LargeString @Core.Computed;
    qrCodeUrl       : String      @Core.Computed  @UI.IsImageURL;
    receipt         : LargeBinary @Core.MediaType: receiptMimeType;
    receiptMimeType : String      @Core.IsMediaType;
    reportedAt      : Timestamp;
    approvedBy      : Association to Players;
    approvedAt      : Timestamp;
    rejectionReason : String(200);
    lastReminderAt  : Timestamp; // último lembrete de vencimento (#36)
    cashMonth       : String(7); // AAAA-MM em que o dinheiro entrou no caixa (aprovação, no fuso do grupo)
}

entity Expenses : cuid, managed, grouped { // caixa do grupo (#21)
    expenseDate        : Date not null;
    description        : String(120) not null;
    category           : ExpenseCategories not null;
    amount             : Decimal(9, 2) not null;
    event              : Association to Events; // churrasco, jogo... (prestação de contas, #28)
    cashMonth          : String(7); // AAAA-MM da data da despesa (srv/lib/cashflow.js)
    attachment         : LargeBinary @Core.MediaType: attachmentMimeType;
    attachmentMimeType : String      @Core.IsMediaType;
}

// Caixa do grupo (#21; seção 4.1): cada dinheiro que entrou (cobrança aprovada)
// ou saiu (despesa) numa linha, com o mês e o evento. Alimenta o saldo, o
// gráfico de entradas x saídas e o filtro por evento. O mês é gravado como
// texto (cashMonth) em vez de calculado aqui: funções de data mudam entre
// SQLite e Postgres, e o mês da aprovação depende do fuso do grupo.
view CashflowRows as
        select from Charges {
            key ID,
                group.ID    as group_ID,
                cashMonth,
                event.ID    as event_ID,
                'INCOME'    as kind     : String(10),
                description,
                amount      as income   : Decimal(11, 2),
                0.0         as expense  : Decimal(11, 2),
                amount      as net      : Decimal(11, 2)
        }
        where
            status = 'APPROVED'
    union all
        select from Expenses {
            key ID,
                group.ID    as group_ID,
                cashMonth,
                event.ID    as event_ID,
                'EXPENSE'   as kind     : String(10),
                description,
                0.0         as income   : Decimal(11, 2),
                amount      as expense  : Decimal(11, 2),
                -amount     as net      : Decimal(11, 2)
        };

// As linhas acima com a associação ao evento (título, ajuda de valores do filtro).
view CashflowEntries as
    select from CashflowRows
    mixin {
        event : Association to Events on event.ID = $projection.event_ID;
    }
    into {
        *,
        event
    };

// Saldo do caixa (seção 4.1): arrecadado (cobranças aprovadas) − despesas.
// Uma linha por grupo (ID = 1 no grupo atual), com zero quando ainda não há
// movimento: por isso parte de Groups, e não das linhas do caixa.
view Balance as
    select from Groups as g {
        key 1                                                                               as ID      : Integer,
            g.ID                                                                            as group_ID,
            coalesce((select sum(c.income) from CashflowRows as c where c.group_ID = g.ID), 0)  as income  : Decimal(11, 2),
            coalesce((select sum(c.expense) from CashflowRows as c where c.group_ID = g.ID), 0) as expense : Decimal(11, 2),
            coalesce((select sum(c.net) from CashflowRows as c where c.group_ID = g.ID), 0)     as balance : Decimal(11, 2)
    };

// ---------- Painel (#24; seção 7.1) ----------
// Fatos dos gráficos do painel: uma linha por item, o SmartChart pede a soma
// por $apply (como o CashflowEntries). O "hoje" das cobranças vencidas vem do
// filtro do app (fuso do grupo), não do banco.

// Presença por jogo: cada confirmado num jogo publicado (aberto, fechado ou realizado).
view AttendanceFacts as
    select from Attendances {
        key ID,
            group.ID        as group_ID,
            event.ID        as event_ID,
            event.eventDate as eventDate,
            event.title     as eventTitle,
            1               as confirmed : Integer
    }
    where
            status                   = 'CONFIRMED'
        and event.eventType.category = 'MATCH'
        and event.status in ('OPEN', 'CLOSED', 'COMPLETED');

// Cobranças em aberto (pendentes ou rejeitadas), com o mês do vencimento em
// texto (AAAA-MM): o gráfico de inadimplência agrupa por ele.
view OpenChargeFacts as
    select from Charges {
        key ID,
            group.ID                                     as group_ID,
            player.ID                                    as player_ID,
            status,
            dueDate,
            substring(cast(dueDate as String(10)), 0, 7) as dueMonth : String(7),
            amount
    }
    where status in ('PENDING', 'REJECTED');

// ---------- Votação (#22; seções 5.2 e 5.4) ----------
// Cédula: uma por jogador cadastrado que confirmou a partida, criada ao abrir
// a votação. Diz quem já votou (submittedAt); as notas não ficam aqui.
entity Ballots : cuid, grouped {
    event       : Association to Events not null;
    voter       : Association to Players not null;
    submittedAt : Timestamp;
    items       : Composition of many BallotItems
                      on items.ballot = $self;
}
// unique (event, voter)

// Rascunho da cédula: um colega por linha (nunca o próprio eleitor). Existe só
// enquanto a cédula não é enviada: no envio vira Votes e é apagado.
entity BallotItems : cuid, grouped {
    ballot      : Association to Ballots not null;
    ratedPlayer : Association to Players not null;
    @assert.range: [1, 5]
    rating      : Integer;
    mvp         : Boolean default false; // "craque da partida" (no máximo 1 por cédula)
}

// Voto definitivo. Anônimo: sem eleitor (só com anonymousVotes desligado) e sem
// managed/createdAt, que permitiriam ligar o voto à cédula pela hora do envio.
entity Votes : cuid, grouped {
    event       : Association to Events not null;
    voter       : Association to Players; // vazio com votos anônimos (padrão)
    ratedPlayer : Association to Players not null;
    @assert.range: [1, 5]
    rating      : Integer not null;
    mvp         : Boolean default false;
}

// Nota de cada jogador em cada partida com a votação encerrada (seção 5.4).
view GameRatingRows as
    select from Votes {
        key event.ID                                          as event_ID  : UUID,
        key ratedPlayer.ID                                    as player_ID : UUID,
            group.ID                                          as group_ID  : UUID,
            cast(avg(rating) as Decimal(4, 2))                as average   : Decimal(4, 2),
            count(1)                                          as votes     : Integer,
            sum(case when mvp = true then 1 else 0 end)       as mvpVotes  : Integer
    }
    where
        event.votingClosedAt is not null
    group by
        event.ID,
        ratedPlayer.ID,
        group.ID;

// As linhas acima com o jogador e o evento (nome na tela do admin).
view GameRatings as
    select from GameRatingRows
    mixin {
        player : Association to Players on player.ID = $projection.player_ID;
        event  : Association to Events on event.ID = $projection.event_ID;
    }
    into {
        *,
        player,
        event
    };

// Seção 4.1: média das médias por partida (cada jogo pesa igual, independentemente
// de quantos votaram). Players.rating guarda o valor do método configurado.
view PlayerRatings as
    select from GameRatingRows {
        key player_ID,
            group_ID,
            cast(avg(average) as Decimal(4, 2)) as rating : Decimal(4, 2),
            count(1)                            as games  : Integer
    }
    group by
        player_ID,
        group_ID;

// Seção 4.1: o último jogo realizado (de cada grupo).
view LastMatch as
    select from Events as m {
        key ID,
            group.ID as group_ID,
            title,
            eventDate,
            startTime,
            location,
            score,
            votingOpenUntil,
            votingClosedAt
    }
    where
            status             = 'COMPLETED'
        and eventType.category = 'MATCH'
        and eventDate          = (
            select max(e.eventDate) from Events as e
            where
                    e.status             = 'COMPLETED'
                and e.eventType.category = 'MATCH'
                and e.group.ID           = m.group.ID
        );

// ---------- Notificações / auditoria ----------
entity Notifications : cuid, managed, grouped {
    player : Association to Players;
    type   : NotificationTypes;
    title  : String(80);
    text   : String(300);
    link   : String(200); // rota interna do app (hash do router)
    isRead : Boolean default false;
}

// Retorno do grupo sobre o app (#38): problema ou ideia, enviado pelo jogador.
entity Feedbacks : cuid, managed, grouped {
    player   : Association to Players not null;
    text     : String(1000) not null;
    screen   : String(100); // tela em que estava
    device   : String(200); // celular e navegador (para achar o problema)
    resolved : Boolean default false;
}

// Última execução de cada job do tick (#36; srv/lib/jobs.js).
entity JobRuns {
    key group      : Association to Groups;
    key job        : String(40);
        lastRunAt  : Timestamp;
        lastKey    : String(40); // dia, mês ou marco já processado: não roda de novo
        lastResult : String(500);
        lastError  : String(500);
}

entity AuditLog : cuid, managed, grouped {
    action     : AuditActions;
    entityName : String(40);
    entityKey  : String(36);
    details    : LargeString;
}

// group_ID das views: fora da API, como o `group` das entidades (aspect grouped).
annotate CashflowRows with { group_ID @cds.api.ignore; };
annotate Balance with { group_ID @cds.api.ignore; };
annotate AttendanceFacts with { group_ID @cds.api.ignore; };
annotate OpenChargeFacts with { group_ID @cds.api.ignore; };
annotate GameRatingRows with { group_ID @cds.api.ignore; };
annotate PlayerRatings with { group_ID @cds.api.ignore; };
annotate LastMatch with { group_ID @cds.api.ignore; };
