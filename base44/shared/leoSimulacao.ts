// ─── Treinar o Léo V1: simulação ─────────────────────────────────────────────
// Roda o MESMO código do respondedor do 8509 (montadores de prompt, catálogo, orçamento do gerente),
// mas com um banco "de simulação": lê os dados reais e guarda toda escrita só na memória da simulação.
// Nunca envia WhatsApp (não há envio aqui), nunca grava Cliente, Pedido, conversa nem etapa de verdade.
// O que seria gravado volta como lista de efeitos, marcada SIMULAÇÃO.

import { invocarIA } from './iaComRetry.ts';
import { carregarCatalogo, buscarNoCatalogo, catalogoParaPrompt } from './catalogoRespondedor.ts';
import { montarResumoGerente } from './gerenteRespondedor.ts';
import { tratarOrcamentoGerente, statusRascunho } from './orcamentoGerente.ts';
import {
  promptVendedor, promptGerente, linhaDeAndamento, linhasDoCadastro, lerSaidaIA, SCHEMA_RESPOSTA, travarRespostaGerente
} from './respondedorLeo.ts';
import { textoDasRegras, regrasDoPrompt, type Regra } from './leoRegras.ts';

export type MsgSim = { de: 'pessoa' | 'leo'; texto: string };
export type EstadoSim = { memoria?: Record<string, any[]>; patches?: Record<string, Record<string, any>>; cliente?: any; conversa?: any };

const resumir = (d: any) => {
  const campos = ['numero_pedido', 'nome', 'cliente_nome', 'total', 'status', 'tipo', 'etapa', 'cpf_cnpj', 'cidade', 'estado'];
  const partes = campos.filter((k) => d?.[k] !== undefined && d?.[k] !== '').map((k) => `${k}=${typeof d[k] === 'object' ? JSON.stringify(d[k]) : d[k]}`);
  if (Array.isArray(d?.itens)) partes.push(`${d.itens.length} itens`);
  return partes.join(', ') || Object.keys(d || {}).slice(0, 6).join(', ');
};

function casa(r: any, q: any): boolean {
  return Object.entries(q || {}).every(([k, v]: [string, any]) => {
    if (v && typeof v === 'object' && Array.isArray(v.$in)) return v.$in.map(String).includes(String(r?.[k]));
    if (v && typeof v === 'object') return true; // operador que a simulação não interpreta: não filtra
    return String(r?.[k] ?? '') === String(v);
  });
}

/**
 * Cliente Base44 de simulação: leituras vão ao banco real (com o que a simulação "gravou" por cima);
 * create/update/delete ficam só em `estado.memoria` / `estado.patches` e viram `efeitos`.
 */
export function base44Simulado(base44: any, estado: EstadoSim, efeitos: string[]) {
  estado.memoria ||= {};
  estado.patches ||= {};
  const real = base44.asServiceRole.entities;
  const aplicar = (nome: string, r: any) => (r && estado.patches![nome]?.[r.id] ? { ...r, ...estado.patches![nome][r.id] } : r);
  const entidades = new Proxy({}, {
    get(_alvo, nomeProp) {
      const nome = String(nomeProp);
      const mem = (estado.memoria![nome] ||= []);
      const api: any = {
        async filter(q: any, ...resto: any[]) {
          const id = q?.id;
          if (typeof id === 'string' && id.startsWith('sim-')) return mem.filter((r) => r.id === id);
          const reais = (await real[nome].filter(q, ...resto)) || [];
          return [...mem.filter((r) => casa(r, q)), ...reais.map((r: any) => aplicar(nome, r))];
        },
        async list(...a: any[]) { return [...mem, ...((await real[nome].list(...a)) || []).map((r: any) => aplicar(nome, r))]; },
        async get(id: string) {
          if (String(id).startsWith('sim-')) return mem.find((r) => r.id === id) || null;
          return aplicar(nome, await real[nome].get(id));
        },
        async create(d: any) {
          const r: any = { ...d, id: 'sim-' + crypto.randomUUID().slice(0, 8), created_date: new Date().toISOString() };
          if (nome === 'Pedido' && d?.numero_pedido) r.numero_pedido = 'SIMULAÇÃO-' + String(d.numero_pedido).replace(/^ORC-\s*/, '');
          mem.push(r);
          efeitos.push(`SIMULAÇÃO: criaria ${nome} (${resumir(r)})`);
          return r;
        },
        async update(id: string, d: any) {
          const m = mem.find((r) => r.id === id);
          if (m) Object.assign(m, d);
          else (estado.patches![nome] ||= {})[id] = { ...(estado.patches![nome]?.[id] || {}), ...d };
          if (!(nome === 'CRMConversa' && String(id).startsWith('sim-'))) efeitos.push(`SIMULAÇÃO: alteraria ${nome} ${String(id).slice(0, 12)} (${Object.keys(d || {}).join(', ')})`);
          return { ...(m || { id }), ...d };
        },
        async delete(id: string) { efeitos.push(`SIMULAÇÃO: apagaria ${nome} ${id}`); return { id }; },
        async bulkCreate(lista: any[]) { return Promise.all((lista || []).map((d) => api.create(d))); }
      };
      return api;
    }
  });
  return {
    asServiceRole: { entities: entidades, integrations: base44.asServiceRole.integrations },
    entities: entidades,
    integrations: base44.asServiceRole.integrations,
    auth: base44.auth
  };
}

const textoConversa = (msgs: MsgSim[], gerente: boolean) => msgs
  .map((m) => (m.de === 'pessoa' ? (gerente ? 'Dono: ' : 'Cliente: ') : (gerente ? 'Gerente: ' : 'Léo: ')) + m.texto)
  .join('\n');

/** Quais regras mais pesaram na resposta: o próprio modelo aponta. É indicação, não prova. */
export async function regrasQuePesaram(base44: any, regras: Regra[], ultima: string, resposta: string) {
  if (!regras.length || !resposta) return [];
  const lista = regras.map((r, i) => `[${i + 1}] (${r.escopo}) ${String(r.texto).replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
  try {
    const ai: any = await invocarIA(base44, {
      prompt: `Um atendente de WhatsApp seguiu as REGRAS numeradas abaixo para responder.\n\nREGRAS:\n${lista}\n\n` +
        `ÚLTIMA MENSAGEM RECEBIDA: ${ultima}\n\nRESPOSTA DADA: ${resposta}\n\n` +
        'Quais regras (no máximo 4) mais determinaram essa resposta? Devolva os números e, para cada uma, uma frase curta dizendo como ela pesou.',
      response_json_schema: {
        type: 'object',
        properties: { regras: { type: 'array', items: { type: 'object', properties: { numero: { type: 'number' }, como: { type: 'string' } }, required: ['numero', 'como'] } } },
        required: ['regras']
      }
    });
    const obj = typeof ai === 'string' ? JSON.parse(ai) : ai;
    return (obj?.regras || []).map((x: any) => ({ regra: regras[Number(x.numero) - 1], como: String(x.como || '') }))
      .filter((x: any) => x.regra).slice(0, 4)
      .map((x: any) => ({ id: x.regra.id || '', chave: x.regra.chave || '', escopo: x.regra.escopo, texto: x.regra.texto, como: x.como }));
  } catch (e) {
    console.error('[SIMULAR] regras que pesaram falhou', e);
    return [];
  }
}

const SEM_CONTEUDO = /^\s*(\[(m[ií]dia|figurinha|sticker|rea[cç][aã]o|mensagem n[aã]o textual)\]\s*)?$/i;

/**
 * Uma rodada de simulação: `mensagens` é a conversa inteira; a última é da pessoa.
 * `regras` = rascunho atual (todas as regras do LeoRegra). Devolve a resposta, efeitos e o novo estado.
 */
export async function simularRodada(base44: any, opts: {
  modo: 'cliente' | 'gerente'; mensagens: MsgSim[]; estado: EstadoSim; regras: Regra[]; tenantId: string; ownerPhone: string;
}) {
  const { modo, mensagens, regras, tenantId, ownerPhone } = opts;
  const estado: EstadoSim = JSON.parse(JSON.stringify(opts.estado || {}));
  const efeitos: string[] = [];
  const ultima = String(mensagens.at(-1)?.texto || '');
  const anteriores = mensagens.slice(0, -1);
  const jaRespondemos = anteriores.some((m) => m.de === 'leo');
  const andamento = linhaDeAndamento(jaRespondemos ? 1 : null, false);

  // Mesma trava da produção (trava 3): sem texto, não responde
  if (SEM_CONTEUDO.test(ultima)) {
    return { resposta: '', silencio: 'Trava de código: mensagem sem texto nem áudio não recebe resposta (nada de "recebi, estou analisando").', efeitos, pesaram: [], estado, caminho: 'trava' };
  }

  if (modo === 'cliente') {
    const regrasUsadas = regrasDoPrompt(regras, 'vendedor');
    let catalogoTexto = 'Catálogo indisponível agora: trate qualquer pergunta de produto como pendência.';
    try {
      const falas = mensagens.filter((m) => m.de === 'pessoa').slice(-4).map((m) => m.texto).join(' ');
      catalogoTexto = catalogoParaPrompt(buscarNoCatalogo(await carregarCatalogo(base44, tenantId), falas));
    } catch (e) { console.error('[SIMULAR] catálogo falhou', e); }
    const prompt = promptVendedor(textoDasRegras(regras, 'vendedor'), linhasDoCadastro(estado.cliente || null), catalogoTexto, textoConversa(mensagens, false), andamento);
    const ai = await invocarIA(base44, { prompt, response_json_schema: SCHEMA_RESPOSTA });
    const { resposta, pendencia, nome, dados } = lerSaidaIA(ai);
    if (pendencia) efeitos.push(`SIMULAÇÃO: registraria pendência para o time: "${pendencia}"`);
    if (nome && !estado.cliente) {
      estado.cliente = { nome, ...Object.fromEntries(Object.entries(dados || {}).filter(([, v]) => String(v || '').trim())) };
      efeitos.push(`SIMULAÇÃO: criaria Cliente "${nome}"`);
    } else if (estado.cliente && dados) {
      const novos = Object.entries(dados).filter(([k, v]) => String(v || '').trim() && !estado.cliente[k]);
      if (novos.length) { Object.assign(estado.cliente, Object.fromEntries(novos)); efeitos.push(`SIMULAÇÃO: completaria o cadastro (${novos.map(([k]) => k).join(', ')})`); }
    }
    const pesaram = await regrasQuePesaram(base44, regrasUsadas, ultima, resposta);
    return { resposta, efeitos, pesaram, estado, caminho: 'vendedor', catalogo: catalogoTexto.slice(0, 1500) };
  }

  // Modo gerente: o orçamento roda com o banco de simulação; a consulta só lê
  const sb = base44Simulado(base44, estado, efeitos);
  estado.conversa ||= { id: 'sim-conversa', telefone: ownerPhone, cliente_id: '', rascunho_orcamento: '', rascunho_orcamento_em: null };
  const conversa = estado.conversa;
  ((estado.memoria!.CRMConversa ||= []) as any[]).splice(0, Infinity, conversa);
  const conversaTexto = textoConversa(mensagens, true);
  const orc = await tratarOrcamentoGerente(sb, tenantId, conversa, ultima, conversaTexto, { regrasOrcamento: textoDasRegras(regras, 'orcamento') });
  if (orc.tratou) {
    if (orc.pdf) efeitos.push('SIMULAÇÃO: mandaria o PDF do orçamento só para o dono');
    const resposta = orc.resposta.replace(/\/Orcamentos\?abrir=sim-[\w-]+/g, '/Orcamentos (SIMULAÇÃO: orçamento não existe de verdade)');
    const pesaram = await regrasQuePesaram(base44, regrasDoPrompt(regras, 'orcamento'), ultima, resposta);
    return { resposta, efeitos, pesaram, estado, caminho: 'orcamento' };
  }
  const resumo = await montarResumoGerente(sb, tenantId, ownerPhone, statusRascunho(conversa));
  const ai = await invocarIA(base44, { prompt: promptGerente(textoDasRegras(regras, 'gerente'), resumo, conversaTexto, andamento) });
  const resposta = travarRespostaGerente(String(ai || ''));
  const pesaram = await regrasQuePesaram(base44, regrasDoPrompt(regras, 'gerente'), ultima, resposta);
  return { resposta, efeitos, pesaram, estado, caminho: 'consulta_gerente' };
}
