// Serviço da conta (multi-grupo, #49; seção 11.4): o que a pessoa faz como conta,
// fora de um grupo. Servido em /odata/v4/account e, pelo adapter, em /odata/v2/account.
// Papel Account: toda sessão tem (inclusive a da conta que ainda não está em grupo).
@requires: 'Account'
service AccountService {
    type GroupInfo {
        ID      : UUID;
        name    : String(60);
        isAdmin : Boolean;
        current : Boolean; // o grupo da sessão
    }

    type SwitchResult {
        isAdmin : Boolean;
    }

    // Grupos em que a conta é membro ativo, por nome.
    function myGroups()                 returns many GroupInfo;

    // Troca o grupo da sessão (regrava o cookie) e lembra dele no próximo login.
    action   switchGroup(groupId : UUID) returns SwitchResult;

    type NewGroupResult {
        groupId : UUID;
    }

    // Cria um grupo (#50; seção 11.5) com quem chamou como admin e já troca a
    // sessão para ele. Dia e hora do jogo vão para a Central de Configurações.
    action   createGroup(name : String(60), defaultWeekday : Integer, defaultTime : Time,
                         timeZone : String(40))   returns NewGroupResult;

    type InvitationInfo {
        ID        : UUID;
        groupName : String(60);
        expiresAt : Timestamp;
    }

    // Convites válidos para o e-mail da conta, em qualquer grupo (#51; seção 11.5).
    function myInvitations()                    returns many InvitationInfo;

    // Aceita o convite: o membro convidado passa a ser desta conta (sem criar
    // outra) e a sessão já troca para o grupo.
    action   joinGroup(invitationId : UUID)     returns SwitchResult;

    // Sai do grupo da sessão (#54): o membro fica inativo; o caixa e o histórico
    // ficam. O único admin de um grupo com outros membros passa o admin antes.
    action   leaveGroup()                           returns LeaveResult;

    // Exclui a conta (#54; exigência das lojas): confere a senha, anonimiza a
    // conta e os membros em todos os grupos e encerra a sessão.
    action   deleteAccount(password : String(100));

    type LeaveResult {
        hasGroup : Boolean; // a sessão foi para outro grupo da conta
    }

    // Dados da própria conta (#55; decisão M6): só quem é dono muda, com a senha.
    // Nome, nascimento e CPF mudam na hora; vale em todos os grupos.
    action   updateAccount(fullName : String(120), birthDate : Date, cpf : String(14), password : String(100)) returns many String;

    // Troca de e-mail: manda um link para o e-mail novo; só muda depois do clique
    // (AuthService.verifyEmail). A resposta é a mesma se o e-mail já tiver conta.
    action   requestEmailChange(newEmail : String(120), password : String(100));
}
