// ─── Nome do contato na agenda do celular conectado (WAHA) ──────────────────
// 16/12/2026 (pedido do Sr. Leo): contatos chegavam como "Não identificado" quando a pessoa não
// tem nome no perfil do WhatsApp, embora o Leo já tenha o nome salvo na agenda do 7206.
// O WAHA devolve o contato com `name` (agenda do celular) e `pushname` (perfil da pessoa).
// Somente leitura: GET /api/contacts?contactId=...&session=... . Qualquer falha = ''.

const NAO_IDENTIFICADO = "Não identificado";

/** Nome que serve para exibir: não vazio, não só número, não marcador de desconhecido. */
export function nomeUtil(nome: unknown): string {
  const s = String(nome ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  if (/^\+?[\d\s().-]+$/.test(s)) return "";
  if ([NAO_IDENTIFICADO.toLowerCase(), "unknown", "desconhecido"].includes(s.toLowerCase())) return "";
  return s.slice(0, 80);
}

/** Do contato devolvido pelo WAHA: primeiro o nome salvo na agenda, depois o do perfil. */
export function nomeDoContatoWaha(contato: any): string {
  return nomeUtil(contato?.name) || nomeUtil(contato?.pushname) || nomeUtil(contato?.pushName) ||
    nomeUtil(contato?.notify) || nomeUtil(contato?.verifiedName) || nomeUtil(contato?.shortName);
}

let ultimoErro = "";

async function contatoNoWaha(
  baseUrl: string, apiKey: string, sessao: string, contactId: string, fetchFn: typeof fetch
): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey) headers["X-Api-Key"] = apiKey;
    const url = `${baseUrl}/api/contacts?contactId=${encodeURIComponent(contactId)}&session=${encodeURIComponent(sessao)}`;
    const res = await fetchFn(url, { method: "GET", headers, signal: ctrl.signal });
    if (!res.ok) {
      ultimoErro = "HTTP " + res.status + " " + (await res.text().catch(() => "")).slice(0, 200);
      return null;
    }
    ultimoErro = "";
    return await res.json().catch(() => null);
  } catch (e) {
    ultimoErro = String((e as any)?.message || e).slice(0, 200);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Nome do contato pela agenda/perfil no WAHA. Tenta o telefone real (@c.us) e depois o LID (@lid).
 * `diagnostico` devolve também as respostas cruas (só para conferência pelo admin).
 */
export async function nomeNaAgenda(
  baseUrl: string, apiKey: string, sessao: string, telefone: string, lid: string,
  fetchFn: typeof fetch = fetch
): Promise<{ nome: string; respostas: any[] }> {
  const respostas: any[] = [];
  if (!baseUrl || !sessao) return { nome: "", respostas };
  const ids = [
    telefone ? String(telefone).replace(/\D/g, "") + "@c.us" : "",
    lid ? String(lid).replace(/\D/g, "") + "@lid" : ""
  ].filter((id) => id.length > 6);
  for (const id of ids) {
    const contato = await contatoNoWaha(baseUrl, apiKey, sessao, id, fetchFn);
    respostas.push({ id, contato, erro: contato ? "" : ultimoErro });
    const nome = nomeDoContatoWaha(contato);
    if (nome) return { nome, respostas };
  }
  return { nome: "", respostas };
}
