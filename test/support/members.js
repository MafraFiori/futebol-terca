// Jogadores nos testes (multi-grupo, #49): cada linha como era o Players antes
// (dados pessoais, senha e campos do grupo misturados) vira a conta + o membro
// do grupo atual. A conta recebe o mesmo ID do membro, então
// SELECT.from("futebol.Accounts", id) acha a conta do jogador `id`.
import { insertMember } from "../../srv/lib/accounts.js";

export async function insertPlayers(...rows) {
  for (const row of rows.flat()) await insertMember(row);
}
