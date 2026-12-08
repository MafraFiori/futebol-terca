using { futebol } from '../db/schema';

@requires: 'Admin'
service AdminService {
    entity Players as projection on futebol.Players excluding { passwordHash };
}