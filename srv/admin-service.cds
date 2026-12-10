using { futebol } from '../db/schema';

@requires: 'Admin'
service AdminService {
    entity Players as projection on futebol.Players excluding { passwordHash };

    // Central de Configurações (#11; tela na #34). Uma linha só (ID = 1):
    // dá para ler e editar, não para criar nem apagar.
    @Capabilities: {
        InsertRestrictions.Insertable: false,
        DeleteRestrictions.Deletable : false,
    }
    entity Settings as projection on futebol.Settings;
}
