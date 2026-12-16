// ─── Nome (numero_pedido) do orçamento ──────────────────────────────────────
// Pedido do Sr. Leo (16/12/2026): o orçamento deixa de ser "ORC-<milissegundos>" e passa a ser
// "ORC- <nome do cliente> - <telefone formatado>", ex.: "ORC- Ricardo Fornasieri - +54 9 11 4048-1277".
// Segundo orçamento do mesmo cliente ganha " (2)", " (3)"...
// Usado pelo painel (Orcamentos.jsx) e pelo WhatsApp (orcamentoGerente.ts → gravar).

const digitos = (s) => String(s || "").replace(/\D/g, "");

/** Telefone em formato internacional legível. Sem número válido devolve "". */
export function formatarTelefoneOrcamento(tel) {
  let d = digitos(tel);
  if (d.length < 8) return "";
  // Número brasileiro sem o 55 (DDD + 8/9 dígitos)
  if ((d.length === 10 || d.length === 11) && !d.startsWith("55")) d = "55" + d;
  const ultimos4 = (n) => n.slice(0, -4) + "-" + n.slice(-4);
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) {
    return `+55 ${d.slice(2, 4)} ${ultimos4(d.slice(4))}`;
  }
  // Argentina celular: 54 9 + área + número (Buenos Aires = 11)
  if (d.startsWith("549") && d.length === 13) {
    const resto = d.slice(3);
    const area = resto.startsWith("11") ? "11" : resto.slice(0, 3);
    return `+54 9 ${area} ${ultimos4(resto.slice(area.length))}`;
  }
  return "+" + d;
}

/** Nome base: "ORC- Nome - +55 37 98888-7777". Sem nome e sem telefone, cai no formato antigo. */
export function nomeBaseOrcamento(nome, telefone) {
  const n = String(nome || "").replace(/\s+/g, " ").trim();
  const t = formatarTelefoneOrcamento(telefone);
  const partes = [n, t].filter(Boolean);
  return partes.length ? "ORC- " + partes.join(" - ") : `ORC-${Date.now()}`;
}

/** Nome final, sem repetir nenhum dos já existentes (lista de numero_pedido). */
export function numeroOrcamento(nome, telefone, existentes = []) {
  const base = nomeBaseOrcamento(nome, telefone);
  const usados = new Set((existentes || []).map((x) => String(x || "").trim()));
  if (!usados.has(base)) return base;
  let n = 2;
  while (usados.has(`${base} (${n})`)) n++;
  return `${base} (${n})`;
}

/** Busca os nomes já usados pelo cliente e devolve o próximo. Nunca lança. */
export async function proximoNumeroOrcamento(entities, fornecedorId, cliente) {
  let existentes = [];
  try {
    if (cliente?.id) {
      const lista = (await entities.Pedido.filter({ fornecedor_id: fornecedorId, cliente_id: cliente.id }, "-created_date", 500)) || [];
      existentes = lista.map((p) => p.numero_pedido);
    }
  } catch (_e) { /* sem lista: segue com o nome base */ }
  return numeroOrcamento(cliente?.nome, cliente?.telefone, existentes);
}
