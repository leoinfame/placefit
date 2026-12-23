// ─── CEP / CPF / CNPJ do cliente no WhatsApp ─────────────────────────────────
// 22/12/2026 (autoatendimento): normalizar, validar, extrair do texto e mascarar.
//  - CNPJ só vale com 14 dígitos e dígito verificador certo; CPF, 11 dígitos e verificador;
//  - número solto ambíguo NÃO vira dado: o chamador pergunta só o que falta;
//  - documento nunca aparece completo em log, alerta, confirmação ou teste: usar mascararDocumento.

export const digitos = (s: unknown) => String(s ?? '').replace(/\D/g, '');

export function cnpjValido(valor: unknown): boolean {
  const d = digitos(valor);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (base: string) => {
    let peso = base.length - 7;
    let soma = 0;
    for (const ch of base) {
      soma += Number(ch) * peso--;
      if (peso < 2) peso = 9;
    }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = calc(d.slice(0, 12));
  const d2 = calc(d.slice(0, 12) + d1);
  return d[12] === String(d1) && d[13] === String(d2);
}

export function cpfValido(valor: unknown): boolean {
  const d = digitos(valor);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const calc = (len: number) => {
    let soma = 0;
    for (let i = 0; i < len; i++) soma += Number(d[i]) * (len + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return d[9] === String(calc(9)) && d[10] === String(calc(10));
}

export const formatarCep = (valor: unknown) => {
  const d = digitos(valor);
  return d.length === 8 ? d.slice(0, 5) + '-' + d.slice(5) : '';
};

const RE_CNPJ = /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g;
const RE_CPF = /\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g;

/** CNPJ no texto (com ou sem pontuação). Devolve o primeiro candidato de 14 dígitos. */
export function extrairCnpj(texto: unknown): { cnpj: string; valido: boolean } | null {
  const t = String(texto ?? '');
  const achados = t.match(new RegExp('(?<!\\d)(?:' + RE_CNPJ.source + ')(?!\\d)', 'g')) || [];
  for (const a of achados) {
    const d = digitos(a);
    if (d.length === 14) return { cnpj: d, valido: cnpjValido(d) };
  }
  return null;
}

/** CEP no texto, fora de CNPJ/CPF/telefone. Devolve os 8 dígitos ou ''. */
export function extrairCep(texto: unknown): string {
  const t = String(texto ?? '').replace(RE_CNPJ, ' ').replace(RE_CPF, ' ');
  const achados = t.match(/(?<!\d)\d{5}-?\d{3}(?!\d)/g) || [];
  for (const a of achados) {
    const d = digitos(a);
    if (d.length === 8) return d;
  }
  return '';
}

/** Documento mascarado: nunca o número completo. */
export function mascararDocumento(valor: unknown): string {
  const d = digitos(valor);
  if (d.length === 14) return `${d.slice(0, 2)}.***.***/****-${d.slice(12)}`;
  if (d.length === 11) return `***.***.***-${d.slice(9)}`;
  return '';
}

/** Tira documentos completos de qualquer texto que vá para log, alerta ou relatório. */
export function mascararDocumentosNoTexto(texto: unknown): string {
  return String(texto ?? '')
    .replace(RE_CNPJ, (m) => (digitos(m).length === 14 ? mascararDocumento(m) : m))
    .replace(RE_CPF, (m) => (digitos(m).length === 11 && cpfValido(m) ? mascararDocumento(m) : m));
}