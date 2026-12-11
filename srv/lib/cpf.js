// CPF (issue #12): no banco só os 11 dígitos; na entrada aceita com ou sem pontuação.

/** Só os dígitos: "529.982.247-25" → "52998224725". */
export function normalizeCpf(value) {
  return String(value ?? '').replace(/\D/g, '');
}

/** Confere os dois dígitos verificadores. Recusa sequências repetidas (111.111.111-11). */
export function isValidCpf(value) {
  const cpf = normalizeCpf(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (length) => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(cpf[i]) * (length + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}
