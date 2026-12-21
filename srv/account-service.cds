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
}
