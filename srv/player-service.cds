using { futebol } from '../db/schema';

// Serviço do app do Jogador (seção 5.2), servido em /odata/v2/player pelo adapter.
// Por enquanto só Me, para o app (#8) ter o que carregar; as próximas issues
// completam (#16 perfil e CPF mascarado, #15 agenda, #19 financeiro...).
@requires: 'Player'
service PlayerService {
    // Cada jogador só enxerga a própria linha.
    @readonly
    @restrict: [{ grant: 'READ', where: 'ID = $user' }]
    entity Me as projection on futebol.Players {
        ID, fullName, nickname, email, phone, position, fieldRole,
        playerType, status, isAdmin, rating, totalGames
    };
}
