// Serviço público de autenticação (issues #5, #6 e #9; seções 3.2, 5.1 e 6.2 da especificação).
// Servido em /odata/v4/auth e, pelo adapter, em /odata/v2/auth.
@requires: 'any'
service AuthService {
    type LoginResult {
        mustChangePassword : Boolean;
        isAdmin            : Boolean; // no grupo em que a sessão abriu
        hasGroup           : Boolean; // false = conta ainda sem grupo (multi-grupo, #49)
    }

    // Entidade virtual das telas de login, esqueci a senha, redefinir e convite (#9):
    // as views ligam o SmartForm a um createEntry dela, que NUNCA é enviado. Ela
    // existe só para os labels e os tipos (DatePicker, CheckBox) virem do metadata.
    // Nada é gravado: qualquer leitura ou escrita é recusada (auth-service.js).
    @cds.persistence.skip
    entity Credentials {
        key ID           : UUID;
            fullName     : String(120) @title: 'Nome completo';
            email        : String(120) @title: 'E-mail';
            password     : String(100) @title: 'Senha';
            cpf          : String(14)  @title: 'CPF';
            birthDate    : Date        @title: 'Data de nascimento';
            newPassword  : String(100) @title: 'Nova senha';
            confirmation : String(100) @title: 'Confirme a nova senha';
            lgpdAccepted : Boolean     @title: 'Li e aceito os termos de uso e a política de privacidade';
    }

    action login(email : String(120), password : String(100))             returns LoginResult;
    action logout();

    // Resposta sempre igual, confiram os dados ou não (não revela quem está cadastrado).
    action forgotPassword(email : String(120), cpf : String(14), birthDate : Date);

    // As duas abaixo já iniciam a sessão (grava o cookie), como o login.
    action resetPassword(token : String(100), newPassword : String(100))   returns LoginResult;
    action acceptInvitation(token : String(100), password : String(100), lgpdAccepted : Boolean) returns LoginResult;

    // Antes do aceite (#51): o grupo do convite e se o e-mail já tem conta (aí a
    // tela pede a senha dela em vez de criar uma). Action, e não function, para o
    // token não ir na URL (e para os logs).
    type InvitationInfo {
        groupName  : String(60);
        hasAccount : Boolean;
    }
    action invitationInfo(token : String(100)) returns InvitationInfo;

    // Cadastro (#50; seção 11.5). A resposta é sempre a mesma, para não revelar
    // quem já tem conta; a conta só entra depois de confirmar o e-mail pelo link.
    action signUp(fullName : String(120), email : String(120), cpf : String(14), birthDate : Date,
                  password : String(100), lgpdAccepted : Boolean);
    // Confirma o e-mail pelo link e já inicia a sessão (ainda sem grupo).
    action verifyEmail(token : String(100))                                 returns LoginResult;

    // Troca de senha de quem está logado (diálogo do mustChangePassword, #9; perfil, #16).
    // Fica aqui, e não no PlayerService, porque o app do admin também precisa dela.
    @requires: 'authenticated-user'
    action changePassword(currentPassword : String(100), newPassword : String(100));
}
