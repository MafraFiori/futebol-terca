// Regras do login (multi-grupo, #49; decisão M5 da seção 11.1). O login é da
// conta e acontece antes de haver um grupo, e uma conta em dois grupos não pode
// ter duas regras: por isso estes valores são do app, e não da Central de
// Configurações de cada grupo (onde ficavam até a v1.5).
export const MAX_LOGIN_ATTEMPTS = 5; // tentativas erradas seguidas antes de bloquear
export const LOGIN_LOCK_MINUTES = 15;
export const RESET_VALIDITY_MINUTES = 30; // link de "esqueci a senha"
export const SESSION_DAYS = 7; // sessão sem uso expira
export const MIN_PASSWORD_LENGTH = 8;
export const EMAIL_VERIFICATION_HOURS = 24; // link de confirmação do cadastro (#50)
export const MAX_OWNED_GROUPS = 10; // grupos que uma conta pode criar (contra abuso, #50)
