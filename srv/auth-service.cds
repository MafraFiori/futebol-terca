// Serviço público de autenticação (issue #5; seções 3.2 e 5.1 da especificação).
// Servido em /odata/v4/auth e, pelo adapter, em /odata/v2/auth.
// Esqueci a senha, redefinir senha e aceitar convite entram nas próximas issues.
@requires: 'any'
service AuthService {
    type LoginResult {
        mustChangePassword : Boolean;
        isAdmin            : Boolean;
    }

    action login(email : String(120), password : String(100)) returns LoginResult;
    action logout();
}
