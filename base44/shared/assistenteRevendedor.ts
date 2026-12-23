// ─── Assistente do CRM para o revendedor verificado (WhatsApp do CRM, 7206) ──
// 22/12/2026. Quem escreve pelo número do CRM com vínculo VERIFICADO
// (VinculoGerenteWhatsApp, o mesmo do modo gerente do 8509) recebe o assistente
// da PRÓPRIA empresa — nunca de outra e nunca pelos dados digitados na conversa:
//  - CNPJ, nome de empresa ou mensagem encaminhada não dão acesso;
//  - a empresa vem só do vínculo verificado (User do vínculo + equipe CRMEquipe ativa);
//  - vínculo ausente, conta que não é revenda ou mais de uma empresa → atendimento humano;
//  - o cliente final (sem vínculo) nunca entra aqui;
//  - a conversa do assistente fica na conta da empresa (owner_id = tenant), fora do
//    funil (origem "assistente", ativo=false): uma empresa nunca vê os dados da outra.
// O motor do orçamento é o mesmo do modo gerente (orcamentoGerente.ts), com a
// confirmação "grava" antes de salvar. O PDF sai só para o revendedor, na conversa
// de origem; nada vai ao cliente final. Nada aqui cria venda, cobrança, nota ou baixa.

import { revendedorDoTelefone } from './vinculoRevendedor.ts';
import { tratarOrcamentoGerente, statusRascunho } from './orcamentoGerente.ts';
import { montarResumoGerente } from './gerenteRespondedor.ts';
import { promptGerente, travarRespostaGerente } from './respondedorLeo.ts';
import { invocarIA } from './iaComRetry.ts';
import { pdfDoOrcamento } from './pdfGerente.ts';

export const MSG_REVENDEDOR_HUMANO = 'Vou pedir para uma pessoa do time confirmar seu acesso e te responder por aqui.';
export const MSG_REVENDEDOR_TEXTO = 'Não consegui ler essa mensagem (áudio ou mídia). Me manda por texto, por favor.';

export type EmpresaRevendedor =
  | { ok: true; motivo?: undefined; tenant: string; empresa: string; conta: any }
  | { ok: false; motivo: 'sem_vinculo' | 'sem_empresa' | 'ambigua'; conta?: any; opcoes?: { id: string; nome: string }[] };

const ehRevenda = (u: any) => Boolean(u) && !['fabricante', 'transportador'].includes(String(u?.tipo_usuario || ''));

/**
 * Empresa em que o revendedor do telefone está atuando. Só o vínculo VERIFICADO conta:
 * o CNPJ, o nome ou uma mensagem encaminhada na conversa nunca dão acesso.
 */
export async function empresaDoRevendedor(base44: any, telefone: string): Promise<EmpresaRevendedor> {
  const vinculo = await revendedorDoTelefone(base44, telefone).catch(() => null);
  if (!vinculo?.user_id) return { ok: false, motivo: 'sem_vinculo' };
  const db = base44.asServiceRole.entities;
  const conta = vinculo.conta;
  const ids = new Set<string>();
  if (ehRevenda(conta) && conta?.disabled !== true) ids.add(String(conta.id));
  let equipe: any[] = [];
  try { equipe = (await db.CRMEquipe.filter({ user_id: conta.id, ativo: true }, '-created_date', 50)) || []; } catch (_) { equipe = []; }
  for (const m of equipe) if (m?.owner_id) ids.add(String(m.owner_id));
  const empresas: { id: string; nome: string }[] = [];
  for (const id of ids) {
    let u: any = null;
    try { u = await db.User.get(id); } catch (_) { u = null; }
    if (u && u.disabled !== true) empresas.push({ id, nome: String(u.empresa || u.full_name || '') });
  }
  if (!empresas.length) return { ok: false, motivo: 'sem_empresa', conta };
  if (empresas.length > 1) return { ok: false, motivo: 'ambigua', conta, opcoes: empresas };
  return { ok: true, tenant: empresas[0].id, empresa: empresas[0].nome, conta };
}

/** Conversa do assistente na conta da própria empresa, fora do funil (ativo=false, origem assistente). */
export async function conversaDoAssistente(db: any, tenant: string, telefone: string, nome: string, agora: string) {
  const tel = String(telefone || '');
  const existente = (await db.CRMConversa.filter({ owner_id: tenant, telefone: tel, origem: 'assistente' }, 'created_date', 1))?.[0];
  if (existente) {
    await db.CRMConversa.update(existente.id, { ultima_interacao: agora });
    return existente;
  }
  return await db.CRMConversa.create({
    owner_id: tenant, telefone: tel, nome_contato: String(nome || 'Revendedor').slice(0, 80), etapa: 'novo',
    origem: 'assistente', ativo: false, ultima_interacao: agora,
    observacoes: 'Conversa do assistente do CRM (orçamento do revendedor verificado).'
  });
}

/** Conversa no formato que o motor do orçamento lê ("Dono:" = revendedor, "Gerente:" = assistente). */
export function montarConversaTexto(msgs: any[]): string {
  return [...(msgs || [])].reverse()
    .map((m: any) => (m.direcao === 'recebida' ? 'Dono: ' : 'Gerente: ') + String(m.conteudo || ''))
    .join('\n');
}

export type CtxAssistente = {
  db: any; base44: any; tenant: string; empresa: string; conversa: any; telefone: string; texto: string;
  enviarTexto: (texto: string) => Promise<{ ok: boolean; id: string; error: string }>;
  enviarPdf: (bytes: Uint8Array, nome: string, legenda: string) => Promise<{ ok: boolean; id: string; error: string }>;
  pdfCfg: { url: string; user: string; pass: string };
  deps?: Partial<{
    orcar: typeof tratarOrcamentoGerente;
    pdf: (pedidoId: string) => Promise<{ bytes: Uint8Array; numero: string }>;
    consultar: (prompt: string) => Promise<string>;
  }>;
};

/** Registra a linha como "pendente" ANTES do envio (o mesmo evento nunca responde duas vezes). */
async function responderTexto(ctx: CtxAssistente, texto: string) {
  const pendente = await ctx.db.CRMMensagem.create({
    owner_id: ctx.tenant, conversa_id: ctx.conversa.id, telefone: ctx.telefone, direcao: 'enviada', tipo: 'texto',
    conteudo: texto, status: 'pendente', meta_message_id: '', erro: '', origem: 'sistema'
  });
  let env: any = { ok: false, id: '', error: '' };
  try { env = await ctx.enviarTexto(texto); } catch (e) { env = { ok: false, id: '', error: String((e as any)?.message || e) }; }
  await ctx.db.CRMMensagem.update(pendente.id, { status: env.ok ? 'enviada' : 'erro', meta_message_id: env.id || '', erro: env.error || '' });
  if (env.ok) await ctx.db.CRMConversa.update(ctx.conversa.id, { ultima_mensagem: texto.slice(0, 200), ultima_interacao: new Date().toISOString() });
  return env;
}

/** PDF nativo do orçamento salvo, só para o revendedor. Falha não cria outro orçamento: informa a etapa. */
async function mandarPdfDoOrcamento(ctx: CtxAssistente, pedidoId: string): Promise<{ ok: boolean; motivo: string }> {
  let bytes: Uint8Array | null = null;
  let numero = '';
  try {
    const r = await (ctx.deps?.pdf || ((id: string) => pdfDoOrcamento(ctx.base44, ctx.tenant, id, ctx.pdfCfg)))(pedidoId);
    bytes = r?.bytes || null;
    numero = String(r?.numero || '');
  } catch (e) { console.error('[REVENDEDOR] PDF falhou', e); }
  const nome = `Orçamento ${numero || 's/nº'}.pdf`;
  if (!bytes?.length) {
    await responderTexto(ctx, 'Não consegui gerar o PDF agora. O orçamento está gravado; abre pelo link do painel.');
    return { ok: false, motivo: 'pdf' };
  }
  const legenda = `${numero} (só pra você; nada foi enviado ao cliente)`;
  const pendente = await ctx.db.CRMMensagem.create({
    owner_id: ctx.tenant, conversa_id: ctx.conversa.id, telefone: ctx.telefone, direcao: 'enviada', tipo: 'documento',
    conteudo: `[PDF: ${nome}]\n${legenda}`, status: 'pendente', meta_message_id: '', erro: '', origem: 'sistema'
  });
  let env: any = { ok: false, id: '', error: '' };
  try { env = await ctx.enviarPdf(bytes, nome, legenda); } catch (e) { env = { ok: false, id: '', error: String((e as any)?.message || e) }; }
  await ctx.db.CRMMensagem.update(pendente.id, { status: env.ok ? 'enviada' : 'erro', meta_message_id: env.id || '', erro: env.error || '' });
  if (env.ok) await ctx.db.CRMConversa.update(ctx.conversa.id, { ultima_mensagem: legenda.slice(0, 200), ultima_interacao: new Date().toISOString() });
  else await responderTexto(ctx, `O orçamento ${numero || ''} está gravado, mas não consegui enviar o PDF agora. Nada foi enviado ao cliente.`.replace('  ', ' '));
  return { ok: env.ok, motivo: env.ok ? '' : 'envio' };
}

/**
 * Responde a mensagem do revendedor verificado: orçamento pelo mesmo motor do modo gerente
 * (com "grava" antes de salvar) ou consulta somente leitura. Uma resposta por mensagem.
 */
export async function atenderAssistenteRevendedor(ctx: CtxAssistente): Promise<{ atuou: boolean; motivo: string }> {
  const msgs = (await ctx.db.CRMMensagem.filter({ owner_id: ctx.tenant, conversa_id: ctx.conversa.id }, '-created_date', 30)) || [];
  const conversaTexto = montarConversaTexto(msgs);
  const orcar = ctx.deps?.orcar || tratarOrcamentoGerente;
  let orc: any = { tratou: false, resposta: '' };
  try {
    orc = await orcar(ctx.base44, ctx.tenant, ctx.conversa, ctx.texto, conversaTexto, { confirmarGravacao: true });
  } catch (e) {
    console.error('[REVENDEDOR] orçamento falhou', e);
    orc = { tratou: true, resposta: 'Deu erro montando o orçamento, nada foi gravado. Tenta de novo ou faz pelo painel.' };
  }
  if (orc.tratou) {
    const env = await responderTexto(ctx, String(orc.resposta || '').slice(0, 3900));
    let pdfOk = true;
    if (env.ok && orc.pdf) pdfOk = (await mandarPdfDoOrcamento(ctx, orc.pdf)).ok;
    return { atuou: env.ok, motivo: orc.gravou ? (pdfOk ? 'orcamento_gravado' : 'orcamento_pdf_falhou') : 'orcamento' };
  }
  // Consulta somente leitura (mesmas rotinas do modo gerente): nada é gravado.
  const resumo = await montarResumoGerente(ctx.base44, ctx.tenant, ctx.telefone, statusRascunho(ctx.conversa));
  const prompt = promptGerente(null, resumo, conversaTexto, '');
  const ai = await (ctx.deps?.consultar || ((p: string) => invocarIA(ctx.base44, { prompt: p })))(prompt);
  const resposta = travarRespostaGerente(String(ai || ''));
  if (!resposta) return { atuou: false, motivo: 'vazio' };
  const env = await responderTexto(ctx, resposta);
  return { atuou: env.ok, motivo: 'consulta' };
}