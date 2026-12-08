// ─── Treinar o Léo V1 (08/12/2026): regras do respondedor do 8509 ────────────
// O dono edita regras (LeoRegra, rascunho) e publica uma versão (LeoPublicacao).
// O respondedor SÓ lê a publicação de maior número; rascunho nunca chega a cliente.
// Sem publicação (ou leitura falhou): o respondedor usa os prompts fixos do código, exatamente
// como antes da V1. Travas (tipo "trava") são garantidas pelo código e nunca entram no prompt.
// Vale só para o 8509 (respondedorLeo: modo vendedor, modo gerente e orçamento do gerente).
// O vendedor/atendente do 7206 não lê nada daqui.

export type Regra = {
  id?: string; chave?: string; texto: string; escopo: 'geral' | 'vendedor' | 'gerente' | 'orcamento';
  ativa?: boolean; ordem?: number; tipo?: 'instrucao' | 'trava'; motivo?: string; versao?: number;
};

export const ESCOPOS = ['geral', 'vendedor', 'gerente', 'orcamento'] as const;
// Teto visível na tela (aviso, não bloqueio)
export const TETO_REGRAS_ATIVAS = 40;
export const TETO_CARACTERES_PROMPT = 8000;

const CACHE_MS = 60000;
let cache: { em: number; regras: Regra[] | null; versao: number } | null = null;

/** Instruções ativas que valem para um prompt. "geral" entra no vendedor e no gerente. */
export function regrasDoPrompt(regras: Regra[], alvo: 'vendedor' | 'gerente' | 'orcamento'): Regra[] {
  return (regras || [])
    .filter((r) => r && r.ativa !== false && (r.tipo || 'instrucao') === 'instrucao' && String(r.texto || '').trim())
    .filter((r) => r.escopo === alvo || (r.escopo === 'geral' && alvo !== 'orcamento'))
    .sort((a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0));
}

/** Texto das regras de um prompt; null = sem publicação, usar o prompt fixo. */
export function textoDasRegras(regras: Regra[] | null, alvo: 'vendedor' | 'gerente' | 'orcamento'): string | null {
  if (!regras) return null;
  return regrasDoPrompt(regras, alvo).map((r) => String(r.texto).trim()).join('\n\n');
}

/** Regras da última versão publicada (cache de 1 min). Falha na leitura = null (prompt fixo). */
export async function regrasPublicadas(base44: any, agora = Date.now()): Promise<{ regras: Regra[] | null; versao: number }> {
  if (cache && agora - cache.em < CACHE_MS) return { regras: cache.regras, versao: cache.versao };
  try {
    const pub = (await base44.asServiceRole.entities.LeoPublicacao.list('-versao', 1))?.[0];
    const regras = pub && Array.isArray(pub.regras) && pub.regras.length ? pub.regras as Regra[] : null;
    cache = { em: agora, regras, versao: regras ? Number(pub.versao) || 0 : 0 };
  } catch (e) {
    console.error('[LEO_REGRAS] leitura da publicação falhou; usando o prompt fixo', e);
    return { regras: null, versao: 0 };
  }
  return { regras: cache.regras, versao: cache.versao };
}

export function limparCacheRegras() { cache = null; }

/** Contadores para a tela: ativas e caracteres por prompt, com avisos acima do teto. */
export function medir(regras: Regra[]) {
  const instr = (regras || []).filter((r) => r.ativa !== false && (r.tipo || 'instrucao') === 'instrucao');
  const chars = (alvo: 'vendedor' | 'gerente' | 'orcamento') => (textoDasRegras(regras, alvo) || '').length;
  const porPrompt = { vendedor: chars('vendedor'), gerente: chars('gerente'), orcamento: chars('orcamento') };
  const avisos: string[] = [];
  if (instr.length > TETO_REGRAS_ATIVAS) avisos.push(`${instr.length} regras ativas (teto ${TETO_REGRAS_ATIVAS}).`);
  for (const [k, v] of Object.entries(porPrompt)) if (v > TETO_CARACTERES_PROMPT) avisos.push(`Prompt ${k}: ${v} caracteres de regras (teto ${TETO_CARACTERES_PROMPT}).`);
  return { ativas: instr.length, caracteres: instr.reduce((s, r) => s + String(r.texto || '').length, 0), porPrompt, avisos };
}

const resumo = (t: string) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 90);
const chaveDe = (r: Regra) => r.chave || r.id || '';

/** O que muda do publicado para o rascunho, em linhas legíveis. */
export function diffRegras(publicadas: Regra[] | null, rascunho: Regra[]): string[] {
  // Travas são código: não mudam por publicação, então ficam fora do diff.
  const semTravas = (rs: Regra[] | null) => (rs || []).filter((r) => r.tipo !== 'trava');
  const antes = new Map(semTravas(publicadas).map((r) => [chaveDe(r), r]));
  const depois = new Map(semTravas(rascunho).map((r) => [chaveDe(r), r]));
  const linhas: string[] = [];
  if (!publicadas && depois.size) linhas.push('Primeira publicação: o Léo deixa o prompt fixo do código e passa a usar estas regras.');
  for (const [k, r] of depois) {
    const a = antes.get(k);
    const rot = `[${r.escopo}] "${resumo(r.texto)}"`;
    if (!a) { if (r.ativa !== false) linhas.push(`+ Nova: ${rot}`); continue; }
    if (String(a.texto).trim() !== String(r.texto).trim()) linhas.push(`~ Texto alterado: ${rot}\n    antes: "${resumo(a.texto)}"`);
    if (a.escopo !== r.escopo) linhas.push(`~ Escopo ${a.escopo} → ${r.escopo}: ${rot}`);
    if ((a.ativa !== false) !== (r.ativa !== false)) linhas.push(`${r.ativa !== false ? '+ Ligada' : '- Desligada'}: ${rot}`);
    if ((Number(a.ordem) || 0) !== (Number(r.ordem) || 0)) linhas.push(`↕ Ordem ${a.ordem} → ${r.ordem}: ${rot}`);
  }
  for (const [k, a] of antes) if (!depois.has(k) && a.ativa !== false) linhas.push(`- Apagada: [${a.escopo}] "${resumo(a.texto)}"`);
  return linhas;
}

/** Cópia do que importa de cada regra, para congelar na publicação. */
export const congelar = (regras: any[]): Regra[] => (regras || []).map((r) => ({
  id: r.id, chave: r.chave || r.id, texto: r.texto, escopo: r.escopo, ativa: r.ativa !== false,
  ordem: Number(r.ordem) || 0, tipo: r.tipo || 'instrucao', motivo: r.motivo || '', versao: Number(r.versao) || 1
}));
