// ─── Juntar conversas duplicadas do mesmo contato (CRM WhatsApp) ────────────
// 16/12/2026 (pedido do Sr. Leo: "o lead é um só para ser administrado").
// Duplicatas vistas na MuscularFit:
//  a) a mesma conversa criada duas vezes no mesmo instante (entregas simultâneas do WAHA);
//  b) conversa antiga que gravou o LID no campo telefone, separada da conversa com o telefone real
//     (o vínculo LID→telefone está no campo contato_lid da conversa boa).
// Regra: um grupo por pessoa (telefone real; o LID vira apelido do telefone quando alguma conversa
// liga os dois). Fica a conversa mais antiga; as mensagens e registros ligados vão para ela; a cópia
// sai da lista (ativo=false) com a observação de onde foi parar. Nada é apagado, nada é enviado.

const dig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const telReal = (v: unknown) => /^55\d{10,11}$/.test(dig(v)) ? dig(v) : "";

const ORDEM_ETAPA = ["novo", "atendimento", "orcamento", "aguardando_resposta", "negociacao", "ganho"];
const NOMES_VAZIOS = ["", "não identificado", "unknown", "desconhecido"];
const nomeVazio = (n: unknown) => NOMES_VAZIOS.includes(String(n ?? "").trim().toLowerCase()) || /^[\d\s+()-]+$/.test(String(n ?? "").trim());

/** Agrupa conversas da mesma pessoa. Devolve só os grupos com mais de uma conversa. */
export function gruposDuplicados(conversas: any[]): any[][] {
  // LID -> telefone real, a partir das conversas que conhecem os dois
  const telDoLid: Record<string, string> = {};
  for (const c of conversas) {
    const tel = telReal(c.telefone);
    const lid = dig(c.contato_lid);
    if (tel && lid) telDoLid[lid] = tel;
  }
  const chaveDe = (c: any) => {
    const tel = telReal(c.telefone);
    if (tel) return "t" + tel;
    const lid = dig(c.contato_lid) || dig(c.telefone);
    if (!lid) return "";
    return telDoLid[lid] ? "t" + telDoLid[lid] : "l" + lid;
  };
  const grupos: Record<string, any[]> = {};
  for (const c of conversas) {
    const k = chaveDe(c);
    if (!k) continue;
    (grupos[k] ||= []).push(c);
  }
  return Object.values(grupos)
    .filter((g) => g.length > 1)
    .map((g) => [...g].sort((a, b) => String(a.created_date || "").localeCompare(String(b.created_date || ""))));
}

/** Campos que a conversa que fica recebe das cópias (sem perder nada que só a cópia tinha). */
export function patchDaJuncao(fica: any, copias: any[]): Record<string, unknown> {
  const todas = [fica, ...copias];
  const patch: Record<string, unknown> = {};
  const tel = todas.map((c) => telReal(c.telefone)).find(Boolean);
  if (tel && telReal(fica.telefone) !== tel) patch.telefone = tel;
  const lid = todas.map((c) => dig(c.contato_lid)).find(Boolean) ||
    todas.map((c) => (telReal(c.telefone) ? "" : dig(c.telefone))).find(Boolean) || "";
  if (lid && !dig(fica.contato_lid)) patch.contato_lid = lid;
  if (!fica.cliente_id) {
    const cli = copias.map((c) => c.cliente_id).find(Boolean);
    if (cli) patch.cliente_id = cli;
  }
  if (nomeVazio(fica.nome_contato)) {
    const nome = copias.map((c) => String(c.nome_contato || "").trim()).find((n) => !nomeVazio(n));
    if (nome) patch.nome_contato = nome;
  }
  // Etapa: a mais avançada do funil; "perdido" só fica se a que fica já estava assim.
  const idx = (e: unknown) => ORDEM_ETAPA.indexOf(String(e || "novo"));
  if (fica.etapa !== "perdido") {
    const melhor = todas.filter((c) => c.etapa !== "perdido").sort((a, b) => idx(b.etapa) - idx(a.etapa))[0];
    if (melhor && idx(melhor.etapa) > idx(fica.etapa)) patch.etapa = melhor.etapa;
  }
  const recente = [...todas].sort((a, b) => String(b.ultima_interacao || "").localeCompare(String(a.ultima_interacao || "")))[0];
  if (recente && recente.id !== fica.id && recente.ultima_interacao) {
    patch.ultima_interacao = recente.ultima_interacao;
    patch.ultima_mensagem = recente.ultima_mensagem || fica.ultima_mensagem || "";
  }
  const naoLidas = todas.reduce((s, c) => s + Number(c.nao_lidas || 0), 0);
  if (naoLidas !== Number(fica.nao_lidas || 0)) patch.nao_lidas = naoLidas;
  const listas = Array.from(new Set(todas.flatMap((c) => c.listas || [])));
  if (listas.length !== (fica.listas || []).length) patch.listas = listas;
  return patch;
}

const LIGADAS = ["CRMMensagem", "CRMAlerta", "CRMBotPausa", "CRMProximoPasso", "LeoCorrecao"];

/** Executa a junção. `simular` só descreve. Devolve o resumo por grupo. */
export async function juntarDuplicadas(db: any, conversas: any[], simular: boolean, hoje: string) {
  const grupos = gruposDuplicados(conversas);
  const resumo: any[] = [];
  for (const [fica, ...copias] of grupos) {
    const patch = patchDaJuncao(fica, copias);
    const item: any = { fica: fica.id, copias: copias.map((c) => c.id), nome: patch.nome_contato || fica.nome_contato, patch, movidos: 0 };
    if (!simular) {
      for (const copia of copias) {
        for (const entidade of LIGADAS) {
          if (!db[entidade]) continue;
          const rows = (await db[entidade].filter({ conversa_id: copia.id }, "created_date", 1000).catch(() => [])) || [];
          for (const r of rows) {
            await db[entidade].update(r.id, { conversa_id: fica.id });
            item.movidos += 1;
          }
        }
        await db.CRMConversa.update(copia.id, {
          ativo: false,
          observacoes: [copia.observacoes, `Juntada na conversa ${fica.id} em ${hoje} (mesmo contato).`].filter(Boolean).join(" ")
        });
      }
      if (Object.keys(patch).length) await db.CRMConversa.update(fica.id, patch);
    }
    resumo.push(item);
  }
  return resumo;
}
