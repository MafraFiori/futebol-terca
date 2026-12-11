using { futebol } from '../db/schema';
using from './annotations/players';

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
    } excluding { passwordHash, sessionsValidAfter, photo, photoMimeType } // foto: perfil do jogador (#16)
    actions {
        // Ações do admin sobre o jogador (#13; seção 5.3). Todas gravam no AuditLog.
        action invite()           returns InvitationResult;
        action resendInvitation() returns InvitationResult;
        action resetPassword()    returns TemporaryPassword;
        action makeAdmin();
        action removeAdmin();
        action deactivate();
        action reactivate();
    };

    type InvitationResult {
        email     : String;
        expiresAt : Timestamp;
        // false quando MAIL_PROVIDER=console: o admin repassa o link por outro meio
        emailSent : Boolean;
        link      : String;
    }

    // Senha temporária: aparece uma única vez para o admin; o banco guarda só o hash.
    type TemporaryPassword {
        password : String;
    }

    // Dropdowns dos enums (seção 4.0; srv/lib/fixed-values.js).
    @readonly
    entity FixedValues as projection on futebol.FixedValues;

    // Central de Configurações (#11; tela na #34). Uma linha só (ID = 1):
    // dá para ler e editar, não para criar nem apagar.
    @Capabilities: {
        InsertRestrictions.Insertable: false,
        DeleteRestrictions.Deletable : false,
    }
    entity Settings as projection on futebol.Settings;
}
