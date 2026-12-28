// ─── Item 023 fase 2 — Vendedor automático do lead (Sr. Leo, 03/11/2026) ────────
// Fluxo híbrido no WhatsApp do CRM (7206):
//  1. lead novo recebe o PDF da tabela e o pedido de lista + CNPJ (item 022e/f);
//  2. cliente manda a lista: sem CNPJ, pedimos CNPJ — ou nome, CPF e endereço com CEP (pessoa física);
//  3. com lista + documento: cadastro pela Receita (telefone = o do WhatsApp), orçamento pelo MESMO motor
//     do gerente (produto, preço e frete são do código; a IA só lê o pedido), PDF do painel, envio ao cliente;
//  4. qualquer dúvida que importa (item que não existe, frete sem tabela, pergunta do cliente) NÃO vai ao
//     cliente: vira alerta "duvida" e o dono é avisado na hora pelo gerente do 8509.
// Travas: só conversa que começou como lead (recebeu boas-vindas), só em Novo/Em atendimento, para se um
// humano respondeu pelo celular, CRM_VENDEDOR=off desliga. Conversa pessoal nunca é tocada.
//
// 22/12/2026 (autoatendimento — correções do piloto MuscularFit):
//  - UMA resposta automática por mensagem nova do cliente: se já respondemos depois dela, não repete;
//    o envio é registrado como "pendente" ANTES de chamar o WhatsApp (resultado incerto não reenvia);
//  - acabou o "Recebi! Estou conferindo...": quando falta algo que o cliente responde, sai UMA pergunta
//    objetiva; quando é incerteza nossa (item sem correspondência, frete fora da tabela, suposição),
//    vira revisão do dono e NADA vai ao cliente;
//  - CEP/CNPJ informados pelo cliente atualizam Meus Clientes (shared/cadastroWhatsapp.ts), mesmo sem lista;
//  - pedido completo: salva UM orçamento por versão (correção atualiza o mesmo), gera o PDF nativo,
//    confere o PDF com o registro e ENVIA uma única vez na própria conversa (exceção aprovada em
//    23/12/2026), sem pedir OK por PDF. Só sai orçamento completo e validado, sem divergência; PDF
//    com erro/divergente ou frete fora da tabela vai para revisão. Desliga com
//    CRM_ORCAMENTO_ENVIO_AUTOMATICO=off (e CRM_VENDEDOR=off desliga o vendedor todo).

import { SCHEMA_PEDIDO, PROMPT_PARSER, montarRascunho, gravar, itensComOrigem } from './orcamentoGerente.ts';
import { invocarIA } from './iaComRetry.ts';
import { moverLeadParaOrcamento } from './funilCrm.js';
import { pediuOrcamento } from './funilAutomatico.ts';
import { conteudoUtil, soCortesia, veioDe, ehComercial, midiaHumana, mensagensNovas, temNovidade, chaveDuvida, jaAvisado, quandoMs } from './gatilhoLead.ts';
import { montarHtmlPedido } from './pedidoPdfHtml.js';
import { scriptCores, imprimirPdf, logoComoDataUrl } from './tabelaPdf.ts';
import { atualizarCadastroDoContato, clienteDoContato } from './cadastroWhatsapp.ts';
import { mascararDocumentosNoTexto } from './documentoCliente.ts';
import { carregarCatalogo, normalizar, type ItemCatalogo } from './catalogoRespondedor.ts';
import { carregarDadosCard } from './cardProduto.ts';
import { atendimentoManual } from './botPausa.ts';
import {
  pedidoDeImagem, perguntaImagemPendente, respostaImagemPendente, resolverImagem,
  imagemProdutoHabilitada, geradorIaHabilitado, legendaIlustracao, legendaFoto, ofertaIlustracao,
  detalhesDoProduto, promptIlustracao, conteudoImagem, imagemAnterior,
  PREFIXO_IA, PREFIXO_FOTO, MSG_IMAGEM_INDISPONIVEL, MSG_IMAGEM_FALHOU
} from './imagemProduto.ts';

const H = 3600000;
export const ESPERA_RAJADA_MS = 15000;
const digitos = (s: string) => String(s || '').replace(/\D/g, '');
export const brl = (v: number) => 'R$ ' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Escolhas de linha já feitas pelo código (não são bloqueio; vão para as observações). */
export const ehMultiplasLinhas = (texto: string) =>
  /mais de uma linha atende|produtos atendem|suportes atendem|sa[ií]ram de linhas diferentes/i.test(String(texto || ''));

/** Pergunta curta só com a quantidade que falta. */
export function perguntaQuantidade(itens: string[] = []) {
  const nomes = [...new Set((itens || []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!nomes.length) return '';
  return nomes.length === 1 ? `Qual a quantidade de ${nomes[0]}?` : `Qual a quantidade de cada item: ${nomes.join('; ')}?`;
}

export function textoNaoCotados(naoCotados: string[] = []) {
  const lista = [...new Set((naoCotados || []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!lista.length) return '';
  return `Não cotado${lista.length > 1 ? 's' : ''}: ${lista.join(' ')}`;
}

export const SCHEMA_LEAD = {
  ...SCHEMA_PEDIDO,
  properties: { ...SCHEMA_PEDIDO.properties, pergunta: { type: 'string' }, endereco: { type: 'string' }, retirada: { type: 'string' } },
  required: [...SCHEMA_PEDIDO.required, 'pergunta', 'endereco', 'retirada']
};

export const PROMPT_LEAD = `CONTEXTO: as mensagens abaixo são de um CLIENTE (lead) que recebeu a tabela de atacado da revenda pelo
WhatsApp e respondeu. Trate o que o CLIENTE escreveu como o pedido (no lugar do "dono" das regras abaixo).
- acao = "orcamento" quando ele mandou itens OU dados de cadastro (CNPJ, CPF, nome, endereço, CEP); senão "consulta".
- cliente.telefone = "" (o sistema usa o número do WhatsApp). cliente.nome só se ELE escreveu o nome/razão social.
- pergunta: se o cliente fez uma pergunta que pede resposta de uma pessoa (prazo, forma de pagamento, desconto,
  produto fora da lista, visita, garantia...), copie a pergunta; senão "".
- endereco: o endereço de entrega que ele escreveu (rua, número, bairro, cidade/UF); senão "".
- retirada: copie "retirada" se o cliente pediu para retirar/buscar o pedido no local em QUALQUER mensagem da
  conversa; senão "". Pedido de retirada não é pergunta.
- Ignore cumprimentos e agradecimentos.
- Se houver RASCUNHO ATUAL, ele é o pedido ativo desta conversa: devolva o pedido COMPLETO com as correções e
  adições da última mensagem do cliente, sem duplicar quantidade do que já está no rascunho. Sem rascunho,
  leia as mensagens do cliente como um pedido só.
- Número solto de 8 dígitos (CEP) ou de 11/14 (CPF/CNPJ) não é item; nome, cumprimento e documento não são lista.

REGRAS DO SISTEMA PARA LER OS ITENS (valem para o cliente):
` + PROMPT_PARSER;

// Mensagens fixas ao cliente (sem IA). Nenhuma diz "recebi a lista" nem promete retorno.
export const MSG_PEDIR_DADOS = 'Para eu montar o orçamento já com o frete, me envia o CNPJ da empresa.\n\nSe a compra for como pessoa física, me manda o nome completo e o CEP de entrega.';
export const MSG_PEDIR_LISTA = 'Me manda a lista dos itens com as quantidades que eu monto o orçamento com o frete.';
export const MSG_PEDIR_CEP = 'Me manda o CEP de entrega que eu calculo o frete.';
export const MSG_PEDIR_NOME = 'Me manda o nome completo (ou a razão social).';
export const MSG_CONFIRMAR_RETIRADA = 'Confirma que você vai retirar o pedido no local, sem frete?';
const PEDIDO_RETIRADA = /\b(retirada|retirar|vou buscar|buscar no|buscar na|busco|vou pegar|pegar no|pego no|recolher|recolho|no local|na fabrica|na revenda|na loja)\b/;
const CONFIRMA_RETIRADA = /^(sim|confirmo|confirmado|pode ser|isso|exato|correto|ok|claro|quero sim|vou retirar|retirada|sim confirmo|sim pode)\b/;
const NEGA_RETIRADA = /^(nao|na verdade|prefiro entrega|quero entrega|melhor entrega|entrega)\b/;
const PEDIDOS_DE_DADO = [MSG_PEDIR_DADOS, MSG_PEDIR_LISTA, MSG_PEDIR_CEP, MSG_PEDIR_NOME];

/** Pergunta objetiva para o que falta do cadastro (documento/endereço), conforme o que o motor pediu. */
export function perguntaCadastro(perguntas: string[] = []) {
  const cep = perguntas.some((p) => /cidade\/uf|\bcep\b/i.test(p));
  const nome = perguntas.some((p) => /nome\/raz/i.test(p));
  if (cep && nome) return 'Me manda o CEP de entrega e o nome completo.';
  if (cep) return MSG_PEDIR_CEP;
  if (nome) return MSG_PEDIR_NOME;
  return MSG_PEDIR_DADOS;
}

export function legendaOrcamento(nome: string, numero: string, total: number, cidade: string, uf: string, retirada = false, naoCotados: string[] = []) {
  const primeiro = String(nome || '').trim().split(/\s+/)[0];
  const destino = [cidade, uf].filter(Boolean).join('/');
  const frete = retirada ? ', retirada no local (sem frete)' : destino ? `, já com o frete para ${destino}` : ', já com o frete';
  const aviso = textoNaoCotados(naoCotados);
  return `${primeiro ? primeiro + ', s' : 'S'}egue o seu orçamento ${numero}.\n` +
    `Total: ${brl(total)}${frete}.\n\n` +
    (aviso ? `${aviso}\n\n` : '') +
    'Válido por 30 dias. Se quiser ajustar algum item ou quantidade, é só me falar por aqui.';
}

/** Observações que vão no PDF do cliente: só as condições do cadastro da revenda, o destino do frete e o padrão usado. */
export function observacoesCliente(owner: any, r: any) {
  const destino = [r?.cliente?.cidade, r?.cliente?.estado].filter(Boolean).join('/');
  const nao = textoNaoCotados(r?.nao_cotados || []);
  const escolhas = (r?.revisar || []).filter(ehMultiplasLinhas);
  return [
    owner?.condicoes_pagamento && `Pagamento: ${String(owner.condicoes_pagamento).trim()}`,
    owner?.prazo_producao && `Prazo: ${String(owner.prazo_producao).trim()}`,
    r?.retirada_confirmada ? 'Retirada no local (sem frete).' : destino && `Frete calculado para ${destino}.`,
    r?.padroes?.length && `Padrão adotado: ${r.padroes.join('; ')}.`,
    nao,
    escolhas.length && `Opção adotada para itens com mais de uma linha: ${escolhas.join(' ')}`,
    owner?.informacoes_frete && String(owner.informacoes_frete).trim()
  ].filter(Boolean).join('<br>');
}

/** O que fazer com o pedido lido (puro, testável). */
export function decidir(pedido: any, r: any | null) {
  const itens = pedido?.itens || [];
  const doc = digitos(pedido?.cliente?.cpf_cnpj || r?.cliente?.cpf_cnpj);
  const nome = String(pedido?.cliente?.nome || r?.cliente?.nome || '').trim();
  const identificado = Boolean(doc || nome || pedido?.cliente?.cliente_id_contato || r?.cliente?.id);
  const pergunta = String(pedido?.pergunta || '').trim();
  if (!itens.length) {
    if (pergunta) return { acao: 'humano', motivos: [`Pergunta do cliente: "${pergunta}"`], pergunta };
    if (identificado) return { acao: 'pedir_lista', motivos: [], pergunta };
    return { acao: 'nada', motivos: [], pergunta };
  }
  // Cliente já cadastrado (ou com nome) não precisa repetir documento; o motor completa o que falta.
  if (!r) {
    if (!identificado) return { acao: 'pedir_dados', motivo: 'documento', motivos: [], pergunta };
    return { acao: 'montar', motivos: [], pergunta };
  }

  const faltamQtd = [...new Set([
    ...((r.semQuantidade || []) as string[]),
    ...((r.revisar || []) as string[])
      .filter((x: string) => /quantidade não informada/i.test(String(x)))
      .map((x: string) => (String(x).match(/^"([^"]+)"/) || ['', ''])[1])
      .filter(Boolean)
  ])];
  if (faltamQtd.length) return { acao: 'perguntar', perguntas: [perguntaQuantidade(faltamQtd)], motivos: [], pergunta };

  const perguntas: string[] = r.perguntas || [];
  const cadastro = perguntas.filter((p: string) => /cliente novo|cidade\/uf|\bcep\b|nome\/raz|CPF\/CNPJ|pra qual cliente/i.test(p));
  const freteSemDestino = perguntas.filter((p: string) => /não calculo o frete|me passa o cep de entrega/i.test(p));
  const frete = perguntas.filter((p: string) => /frete/i.test(p) && !freteSemDestino.includes(p));
  const aoCliente = perguntas.filter((p: string) => !cadastro.includes(p) && !frete.includes(p) && !freteSemDestino.includes(p));

  const freteOk = String(r.frete_origem || '').startsWith('tabela') || String(r.frete_origem || '').startsWith('retirada');
  const temPerguntaCliente = Boolean(aoCliente.length || freteSemDestino.length || cadastro.length);
  const motivos: string[] = [];
  // Item sem correspondência fica fora do orçamento e vai nas observações/mensagem; não bloqueia.
  // Escolha de linha já feita pelo código (mais de uma linha atende) vai nas observações; não bloqueia.
  const revisarBloqueantes = (r.revisar || []).filter((x: string) => !ehMultiplasLinhas(x) && !/quantidade não informada/i.test(String(x)));
  if (revisarBloqueantes.length) motivos.push(...revisarBloqueantes);
  if ((r.frete === null || !freteOk) && !freteSemDestino.length) motivos.push('Frete não saiu da tabela de frete.');
  if ((r.ressalvas || []).some((x: string) => /confer[eê]ncia|indispon[ií]vel/i.test(x))) motivos.push(...r.ressalvas.filter((x: string) => /confer[eê]ncia|indispon[ií]vel/i.test(x)));
  if (r.itens?.some((i: any) => ('preco_unitario' in i && !(Number(i.preco_unitario) > 0)) || ('quantidade' in i && !(Number(i.quantidade) > 0)))) motivos.push('Item sem preço ou quantidade válidos.');
  // Sem itens cotados só é revisão quando não há pergunta pendente para o cliente responder
  if ((!temPerguntaCliente || pergunta) && (!(Number(r.total) > 0) || !r.itens?.length)) motivos.push('Orçamento sem itens cotados.');

  if (motivos.length) {
    return { acao: 'revisar', motivos: [...motivos, ...frete, ...cadastro, ...aoCliente].filter(Boolean), pergunta };
  }
  if (!r.pronto) {
    // Falta só resposta do cliente (produto, peso, opção ou CEP do cadastro) → pergunta objetiva.
    if (aoCliente.length) return { acao: 'perguntar', perguntas: aoCliente, motivos: [], pergunta };
    if (freteSemDestino.length) return { acao: 'pedir_dados', motivo: 'cep', motivos: freteSemDestino, pergunta };
    if (cadastro.length && !frete.length) return { acao: 'pedir_dados', motivo: 'endereco', motivos: cadastro, pergunta };
    return { acao: 'revisar', motivos: [...frete, ...cadastro, ...aoCliente].filter(Boolean), pergunta };
  }
  return { acao: 'enviar', motivos: [], pergunta };
}

/** Mensagem enviada por uma PESSOA pelo celular (não o sistema, não eco do PDF): o humano assumiu. */
export function humanoAssumiu(msgs: any[], desdeIso: string) {
  const sist = msgs.filter((m) => m.origem === 'sistema').map((m) => String(m.conteudo || ''));
  return msgs.some((m) => m.created_date > desdeIso && midiaHumana(m, msgs)) || msgs.some((m) => m.direcao === 'enviada' && m.origem === 'waha' && m.created_date > desdeIso &&
    !/^\[(m[ií]dia|mensagem n[aã]o textual)/i.test(String(m.conteudo || '')) &&
    !sist.some((s) => s && String(m.conteudo || '').length > 10 && s.includes(String(m.conteudo).slice(0, 40))));
}

export type Ctx = {
  db: any; base44: any; owner: any; conversa: any; messageId: string;
  enviarTexto: (texto: string) => Promise<{ ok: boolean; id: string; error: string }>;
  enviarPdf: (bytes: Uint8Array, nome: string, legenda: string) => Promise<{ ok: boolean; id: string; error: string }>;
  /** Mídia (foto do catálogo ou ilustração) com legenda. incerto=true quando o envio não confirmou nem falhou. */
  enviarImagem?: (bytes: Uint8Array, nome: string, legenda: string) => Promise<{ ok: boolean; id: string; error: string; incerto?: boolean }>;
  pdfCfg: { url: string; user: string; pass: string };
  avisarDono: (alertas: any[]) => Promise<void>;
  esperar?: (ms: number) => Promise<void>;
  /** Primeira mensagem do lead: a saudação ainda não saiu (o webhook decide entre saudação e orçamento). */
  boasVindasPendente?: boolean;
  /** Teste/força: envio automático do orçamento. Padrão = segredo CRM_ORCAMENTO_ENVIO_AUTOMATICO === "on". */
  envioAutomatico?: boolean;
  /** Teste/força: gerador de ilustração por IA. Padrão = segredo CRM_IMAGEM_IA === "on". */
  geradorIa?: boolean;
  deps?: Partial<{
    ler: (prompt: string) => Promise<any>;
    montar: (pedido: any, anterior: any, opcoes?: { modoLead?: boolean }) => Promise<any>;
    gravar: (r: any, opcoes: any) => Promise<any>;
    pdf: (html: string) => Promise<Uint8Array>;
    consultarCnpj: (d: string) => Promise<any>;
    consultarCep: (c: string) => Promise<any>;
    gerarImagem: (args: { prompt: string; referencia?: string }) => Promise<{ url: string }>;
    baixarImagem: (url: string) => Promise<Uint8Array | null>;
  }>;
};

/** Envio automático do orçamento completo e validado (exceção aprovada em 23/12/2026).
 *  Ligado por padrão no autoatendimento; CRM_ORCAMENTO_ENVIO_AUTOMATICO=off desliga. */
export function envioOrcamentoAutorizado(ctx: Ctx): boolean {
  if (typeof ctx.envioAutomatico === 'boolean') return ctx.envioAutomatico;
  const v = String((globalThis as any).Deno?.env?.get?.('CRM_ORCAMENTO_ENVIO_AUTOMATICO') || '').trim().toLowerCase();
  return v !== 'off';
}

/** Registra a linha da mensagem como "pendente" ANTES do envio (resultado incerto nunca reenvia). */
async function enviarTextoRegistrado(ctx: Ctx, texto: string) {
  const pendente = await ctx.db.CRMMensagem.create({
    owner_id: ctx.owner.id, conversa_id: ctx.conversa.id, telefone: ctx.conversa.telefone || '',
    direcao: 'enviada', tipo: 'texto', conteudo: texto, status: 'pendente',
    meta_message_id: '', erro: '', origem: 'sistema'
  });
  let env: any = { ok: false, id: '', error: '' };
  try { env = await ctx.enviarTexto(texto); } catch (e) { env = { ok: false, id: '', error: String((e as any)?.message || e) }; }
  await ctx.db.CRMMensagem.update(pendente.id, {
    status: env.ok ? 'enviada' : 'erro', meta_message_id: env.id || '', erro: env.error || ''
  });
  if (env.ok) await ctx.db.CRMConversa.update(ctx.conversa.id, { ultima_mensagem: texto.slice(0, 200), ultima_interacao: new Date().toISOString() });
  return env;
}

/** Manda uma mensagem fixa no máximo 1x a cada 6 h na conversa. Pendente/concluída não reenvia; erro sim. */
async function mandarUmaVez(ctx: Ctx, msgs: any[], texto: string) {
  const ja = msgs.some((m) => m.origem === 'sistema' && m.direcao === 'enviada' && m.conteudo === texto && m.status !== 'erro' && Date.now() - quandoMs(m) < 6 * H);
  if (ja) return false;
  const env = await enviarTextoRegistrado(ctx, texto);
  return env.ok;
}

async function registrarAlerta(ctx: Ctx, chave: string, detalhe: string, gravidade = 'info', titulo = '') {
  const anterior = (await ctx.db.CRMAlerta.filter({ conversa_id: ctx.conversa.id, chave }, '-created_date', 1))?.[0];
  if (anterior && anterior.status === 'aberto') return;
  await ctx.db.CRMAlerta.create({
    owner_id: ctx.owner.id, tipo: 'duvida', gravidade, status: 'aberto', whatsapp_status: 'so_painel',
    chave, conversa_id: ctx.conversa.id,
    titulo: (titulo || `Cadastro do cliente: ${ctx.conversa.nome_contato || 'contato'}`).slice(0, 200),
    detalhe: mascararDocumentosNoTexto(detalhe).slice(0, 1500)
  });
}

/** Avisa o dono uma vez por dúvida. `discreto` = só no painel, sem texto ao cliente. Nada vai ao cliente. */
async function escalar(ctx: Ctx, msgs: any[], motivos: string[], resumo: string, discreto = false): Promise<string> {
  const chave = chaveDuvida(ctx.conversa.id, motivos, resumo);
  const anteriores = await ctx.db.CRMAlerta.filter({ conversa_id: ctx.conversa.id, tipo: 'duvida' }, '-created_date', 50);
  if (jaAvisado(anteriores, chave)) return 'repetido';
  if (discreto) {
    await ctx.db.CRMAlerta.create({
      owner_id: ctx.owner.id, tipo: 'duvida', gravidade: 'info', status: 'aberto', whatsapp_status: 'so_painel',
      chave, conversa_id: ctx.conversa.id,
      titulo: `Mensagem sem pedido de compra: ${ctx.conversa.nome_contato || 'contato'}`,
      detalhe: mascararDocumentosNoTexto([...motivos, resumo].filter(Boolean).join(' | ')).slice(0, 1500)
    });
    return 'alerta_discreto';
  }
  const alerta = await ctx.db.CRMAlerta.create({
    owner_id: ctx.owner.id, tipo: 'duvida', gravidade: 'grave', status: 'aberto', whatsapp_status: '',
    chave, conversa_id: ctx.conversa.id,
    titulo: `Lead esperando você: ${ctx.conversa.nome_contato || 'contato'} — o vendedor automático parou`,
    detalhe: mascararDocumentosNoTexto([...motivos, resumo].filter(Boolean).join(' | ')).slice(0, 1500)
  });
  await ctx.avisarDono([alerta]);
  return 'escalou';
}

/** Pedido ativo desta conversa (rascunho do lead). Só continua se o orçamento salvo ainda estiver pendente. */
async function lerPedidoAtivo(ctx: Ctx) {
  try {
    const a = JSON.parse(String(ctx.conversa?.rascunho_orcamento || ''));
    if (!a?.lead || !a?.gravado_id) return null;
    const ped = (await ctx.db.Pedido.filter({ id: a.gravado_id, fornecedor_id: ctx.owner.id }, '-created_date', 1))?.[0];
    if (!ped || ped.tipo !== 'orcamento' || ped.status !== 'pendente') return null;
    return a;
  } catch {
    return null;
  }
}

function assinaturaDoOrcamento(r: any, p: any) {
  return JSON.stringify({
    id: p?.id || '', itens: (r.itens || []).map((i: any) => [i.cod || i.nome, Number(i.quantidade), Number(i.preco_unitario)]),
    frete: Number(r.frete), total: Number(r.total), cliente: r.cliente?.id || '', cidade: r.cliente?.cidade || '', estado: r.cliente?.estado || ''
  });
}

async function salvarPedidoAtivo(ctx: Ctx, r: any, p: any) {
  const ativo = { ...r, lead: true, gravado_id: p.id, gravado_numero: p.numero_pedido, assinatura: assinaturaDoOrcamento(r, p), preparado_em: new Date().toISOString() };
  const json = JSON.stringify(ativo);
  await ctx.db.CRMConversa.update(ctx.conversa.id, { rascunho_orcamento: json, rascunho_orcamento_em: new Date().toISOString() });
  ctx.conversa.rascunho_orcamento = json;
  ctx.conversa.rascunho_orcamento_em = ativo.preparado_em;
}

/** Retorno preparado: fica no painel para aprovação manual. Nada sai pelo WhatsApp. */
async function prepararRetorno(ctx: Ctx, p: any, legenda: string, resumoTexto: string, cli: any, temPdf: boolean) {
  const chave = `orcamento_preparado:${p.id}`;
  const dados = {
    owner_id: ctx.owner.id, tipo: 'duvida', gravidade: 'info', status: 'aberto', whatsapp_status: 'so_painel',
    chave, conversa_id: ctx.conversa.id, ref_id: p.id,
    titulo: `Orçamento ${p.numero_pedido} pronto para ${ctx.conversa.nome_contato || cli?.nome || 'o cliente'} — envio aguarda sua aprovação`,
    detalhe: mascararDocumentosNoTexto(`Nada foi enviado ao cliente. Mensagem preparada:\n${legenda}\n\nResumo:\n${resumoTexto}` +
      (temPdf ? `\n\nPDF: Orçamento ${p.numero_pedido}.pdf (aba Orçamentos).` : '\n\nO PDF não saiu agora; o resumo acima está pronto para enviar.')).slice(0, 1500)
  };
  const aberto = (await ctx.db.CRMAlerta.filter({ conversa_id: ctx.conversa.id, chave }, '-created_date', 1))?.[0];
  if (aberto) await ctx.db.CRMAlerta.update(aberto.id, dados);
  else await ctx.db.CRMAlerta.create(dados);
}

/** Texto do resumo do orçamento (usado no retorno preparado e no plano B sem PDF). */
function resumoDoOrcamento(r: any, p: any, legenda: string) {
  const linhas = (r.itens || []).map((i: any) => `• ${i.quantidade} x ${i.nome} — ${brl(i.subtotal)}`).join('\n');
  return `${legenda.split('\n')[0]}\n\n${linhas}\nFrete: ${brl(r.frete)}\n*Total: ${brl(p.total)}*\n\nVálido por 30 dias. Se quiser ajustar algo, é só me falar por aqui.`;
}

const brlHtml = (v: number) => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const dataBr = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');

/**
 * Confere se o PDF gerado bate com o registro salvo: cliente, itens (nome, quantidade, preço,
 * subtotal), subtotal, frete, total, emissão, validade e ausência de nota interna.
 * Devolve a lista do que diverge; vazia = pode enviar.
 */
export function conferirPdfComRegistro(html: string, p: any, cli: any, r: any): string[] {
  const h = String(html || '');
  const falta: string[] = [];
  if (!h.includes('ORÇAMENTO') || !String(p?.numero_pedido || '') || !h.includes(String(p.numero_pedido))) falta.push('cabeçalho/número');
  const nomeCli = String(cli?.nome || p?.cliente_nome || '').trim();
  if (!nomeCli || !h.includes(nomeCli)) falta.push('cliente');
  const itens = p?.itens || [];
  if (!itens.length) falta.push('itens');
  for (const i of itens) {
    const ref = String(i.cod || i.nome || 'item');
    if (String(i.nome || '') && !h.includes(String(i.nome))) falta.push(`nome do item ${ref}`);
    if (!h.includes(`>${i.quantidade}<`)) falta.push(`quantidade ${ref}`);
    if (!h.includes(brlHtml(i.preco_unitario))) falta.push(`preço ${ref}`);
    if (!h.includes(brlHtml(i.subtotal))) falta.push(`subtotal do item ${ref}`);
  }
  if (!h.includes(brlHtml(p.subtotal))) falta.push('subtotal');
  if (Number(p.frete) > 0 && !h.includes(brlHtml(p.frete))) falta.push('frete');
  if (!h.includes(brlHtml(p.total))) falta.push('total');
  if (p?.data_pedido) {
    if (!h.includes(`Emitido em ${dataBr(p.data_pedido)}`)) falta.push('emissão');
    const v = new Date(p.data_pedido); v.setDate(v.getDate() + 30);
    if (!h.includes(`Válido até ${v.toLocaleDateString('pt-BR')}`)) falta.push('validade');
  } else falta.push('data de emissão');
  if (/preco_fabricante|Ressalva|Suposi/i.test(h)) falta.push('nota interna');
  if (p?.cliente_id && r?.cliente?.id && String(p.cliente_id) !== String(r.cliente.id)) falta.push('cliente diferente do registro');
  if (r) {
    if (Number(p.subtotal) !== Number(r.subtotal)) falta.push('subtotal diferente do registro');
    if (Number(p.frete || 0) !== Number(r.frete || 0)) falta.push('frete diferente do registro');
    if (Number(p.total) !== Number(r.total)) falta.push('total diferente do registro');
    const itensR = r.itens || [];
    if (itens.length !== itensR.length) falta.push('quantidade de itens diferente do registro');
    for (let i = 0; i < Math.min(itens.length, itensR.length); i++) {
      const a = itens[i]; const b = itensR[i];
      if (String(a.nome) !== String(b.nome) || Number(a.quantidade) !== Number(b.quantidade) || Number(a.subtotal) !== Number(b.subtotal) ||
        (b.preco_unitario !== undefined && Number(a.preco_unitario) !== Number(b.preco_unitario))) falta.push(`item ${i + 1} diferente do registro`);
    }
  }
  return [...new Set(falta)];
}

// ── Imagem/foto pedida pelo cliente (22/12/2026) ──────────────────────────────
// Só quando o cliente pede foto ou imagem de um produto: identifica item e variante pelo
// catálogo da empresa da conversa; manda a foto verificada (foto real) ou a ilustração por IA
// (desligada por padrão) com legenda; sem foto confirmada, oferece a ilustração sem trocar.
const MAX_IMAGEM_BYTES = 6 * 1024 * 1024;

async function baixarImagem(url: string): Promise<Uint8Array | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    return bytes.length && bytes.length <= MAX_IMAGEM_BYTES ? bytes : null;
  } catch { return null; }
}

/** Dados verificados do item: mesma camada de dados da opção "Gerar imagem" de Meus Produtos (cardProduto), sem gravar nada. */
async function dadosDoItemParaImagem(ctx: Ctx, item: ItemCatalogo) {
  let card: any = null;
  try {
    const sp = (await ctx.db.SupplierProduct.filter({ supplier_id: ctx.owner.id, product_id: item.product_id }, '-created_date', 1))?.[0];
    if (sp?.id) card = await carregarDadosCard(ctx.base44, ctx.owner, sp.id);
  } catch (e) { console.error('[VENDEDOR] camada de dados do card falhou; uso o catálogo', e); }
  const tmpl = (await ctx.db.ProductTemplate.filter({ id: item.product_id }, '-created_date', 1))?.[0] || {};
  const nome = String(card?.nome || tmpl.nome || item.nome || '').trim();
  const foto = String(card?.foto || tmpl.foto || '').trim();
  const slug = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'produto';
  return { nome, foto, detalhes: detalhesDoProduto(tmpl), slug };
}

/** Envia a mídia com legenda e registra: linha "pendente" ANTES; erro definitivo vira "erro"; incerto fica "pendente". */
async function enviarImagemRegistrada(ctx: Ctx, bytes: Uint8Array, nomeArquivo: string, legenda: string, conteudo: string) {
  const pendente = await ctx.db.CRMMensagem.create({
    owner_id: ctx.owner.id, conversa_id: ctx.conversa.id, telefone: ctx.conversa.telefone || '',
    direcao: 'enviada', tipo: 'imagem', conteudo, status: 'pendente', meta_message_id: '', erro: '', origem: 'sistema'
  });
  let env: any = { ok: false, id: '', error: 'envio de imagem indisponível', incerto: false };
  if (ctx.enviarImagem) {
    try { env = await ctx.enviarImagem(bytes, nomeArquivo, legenda); } catch (e) { env = { ok: false, id: '', error: String((e as any)?.message || e), incerto: true }; }
  }
  await ctx.db.CRMMensagem.update(pendente.id, {
    status: env.ok ? 'enviada' : env.incerto ? 'pendente' : 'erro', meta_message_id: env.id || '', erro: env.error || ''
  });
  if (env.ok) await ctx.db.CRMConversa.update(ctx.conversa.id, { ultima_mensagem: legenda.slice(0, 200), ultima_interacao: new Date().toISOString() });
  return env;
}

/** Avisa o dono no painel (uma vez) e responde a limitação uma vez ao cliente. */
async function imagemIndisponivel(ctx: Ctx, msgs: any[], chave: string, texto: string, motivo: string) {
  await registrarAlerta(ctx, `imagem:${ctx.conversa.id}:${chave}`.slice(0, 180), motivo, 'info',
    `Imagem pedida por ${ctx.conversa.nome_contato || 'contato'}`);
  return mandarUmaVez(ctx, msgs, texto);
}

/**
 * Trata pedido de foto/imagem do cliente. Devolve null quando a mensagem não é pedido de imagem
 * (segue o fluxo normal do vendedor). Uma resposta por mensagem: mídia com legenda OU pergunta.
 */
async function atenderImagem(ctx: Ctx, msgs: any[], textoNovo: string): Promise<{ atuou: boolean; motivo: string } | null> {
  if (!imagemProdutoHabilitada()) return null;
  // Resposta à nossa pergunta de imagem vale pela ÚLTIMA linha da rajada (a mensagem nova):
  // as linhas anteriores são o pedido que já virou pergunta.
  const pendente = perguntaImagemPendente(msgs);
  const ultimaLinha = String(textoNovo || '').trim().split(/\n+/).pop() || '';
  const resposta = pendente ? respostaImagemPendente(pendente, ultimaLinha) : null;
  const pedido = resposta ? null : pedidoDeImagem(textoNovo);
  const alvo = resposta || (pedido?.pediu ? pedido : null);
  if (!alvo) return null;
  if (await atendimentoManual(ctx.base44, ctx.conversa.id)) return { atuou: false, motivo: 'humano' };

  const catalogo = await carregarCatalogo(ctx.base44, ctx.owner.id);
  const res = resolverImagem(catalogo, alvo.descricao, alvo.fotoReal);
  if (res.status !== 'ok') return { atuou: await mandarUmaVez(ctx, msgs, res.pergunta), motivo: 'imagem_perguntou' };

  const item = res.item;
  const dados = await dadosDoItemParaImagem(ctx, item);
  // Reentrega do mesmo evento: a mesma imagem já saiu em resposta a esta mensagem → não repete.
  const ultimaRecebida = msgs.find((m: any) => m.direcao === 'recebida');
  const jaEnviadaParaEsta = (a: { status: string; em: number } | null) =>
    Boolean(a && a.status === 'enviada' && ultimaRecebida && a.em > quandoMs(ultimaRecebida));

  if (alvo.fotoReal) {
    // Foto real: só a foto verificada do catálogo. Sem ela, oferece a ilustração (nunca troca sozinho).
    if (!dados.foto) return { atuou: await mandarUmaVez(ctx, msgs, ofertaIlustracao(dados.nome)), motivo: 'imagem_sem_foto' };
    const legenda = legendaFoto(dados.nome);
    const anterior = imagemAnterior(msgs, PREFIXO_FOTO, legenda);
    if (anterior?.status === 'pendente') return { atuou: false, motivo: 'imagem_incerta' };
    if (jaEnviadaParaEsta(anterior)) return { atuou: false, motivo: 'imagem_ja_enviada' };
    const bytes = await (ctx.deps?.baixarImagem || baixarImagem)(dados.foto);
    if (!bytes?.length) {
      return { atuou: await imagemIndisponivel(ctx, msgs, `falhou:${item.product_id}`, MSG_IMAGEM_FALHOU, `Não consegui baixar a foto do catálogo de "${dados.nome}".`), motivo: 'imagem_falhou' };
    }
    const env = await enviarImagemRegistrada(ctx, bytes, `${dados.slug}.jpg`, legenda, conteudoImagem(PREFIXO_FOTO, dados.foto, legenda));
    return { atuou: env.ok, motivo: env.ok ? 'imagem_enviada' : 'imagem_falhou' };
  }

  // Ilustração por IA: DESLIGADA por padrão (consome créditos) — só com CRM_IMAGEM_IA=on.
  const legenda = legendaIlustracao(dados.nome);
  const anterior = imagemAnterior(msgs, PREFIXO_IA, legenda);
  if (anterior?.status === 'pendente') return { atuou: false, motivo: 'imagem_incerta' };
  if (jaEnviadaParaEsta(anterior)) return { atuou: false, motivo: 'imagem_ja_enviada' };
  const ligado = typeof ctx.geradorIa === 'boolean' ? ctx.geradorIa : geradorIaHabilitado();
  if (!ligado) {
    return { atuou: await imagemIndisponivel(ctx, msgs, `ia_desligada:${item.product_id}`, MSG_IMAGEM_INDISPONIVEL, `Cliente pediu ilustração de "${dados.nome}" e o gerador por IA está desligado (CRM_IMAGEM_IA).`), motivo: 'imagem_limite' };
  }
  let url = anterior?.url || '';
  if (!url) {
    const gerar = ctx.deps?.gerarImagem || (async (a: any) => {
      const r: any = await ctx.base44.asServiceRole.integrations.Core.GenerateImage({
        prompt: a.prompt, ...(a.referencia ? { existing_image_urls: [a.referencia] } : {}), aspect_ratio: '1:1'
      });
      return { url: String(r?.url || '') };
    });
    try {
      const r = await gerar({ prompt: promptIlustracao(dados.nome, dados.detalhes), referencia: dados.foto || undefined });
      url = String(r?.url || '').trim();
    } catch (e) { console.error('[VENDEDOR] geração de imagem falhou', e); url = ''; }
    if (!url) return { atuou: await imagemIndisponivel(ctx, msgs, `ia_falhou:${item.product_id}`, MSG_IMAGEM_FALHOU, `A geração de ilustração de "${dados.nome}" falhou.`), motivo: 'imagem_falhou' };
  }
  const bytes = await (ctx.deps?.baixarImagem || baixarImagem)(url);
  if (!bytes?.length) {
    return { atuou: await imagemIndisponivel(ctx, msgs, `download:${item.product_id}`, MSG_IMAGEM_FALHOU, `A ilustração de "${dados.nome}" foi gerada, mas não consegui baixá-la.`), motivo: 'imagem_falhou' };
  }
  const env = await enviarImagemRegistrada(ctx, bytes, `${dados.slug}-ilustracao.png`, legenda, conteudoImagem(PREFIXO_IA, url, legenda));
  return { atuou: env.ok, motivo: env.ok ? 'imagem_enviada' : 'imagem_falhou' };
}

/**
 * Atende a mensagem `messageId` de um lead. Nunca lança.
 * Devolve { atuou, motivo } — atuou = mandou algo ao cliente, preparou o orçamento ou avisou o dono.
 */
export async function atenderLead(ctx: Ctx): Promise<{ atuou: boolean; motivo: string }> {
  try {
    if (String((globalThis as any).Deno?.env?.get?.('CRM_VENDEDOR') || '').trim().toLowerCase() === 'off') return { atuou: false, motivo: 'desligado' };
    // "orcamento" = cliente já passou dados e lista, falta o orçamento: o vendedor ainda pode montá-lo.
    if (!['novo', 'atendimento', 'orcamento', 'aguardando_automatica'].includes(String(ctx.conversa?.etapa || 'novo'))) return { atuou: false, motivo: 'etapa' };
    if (!/^55\d{10,11}$/.test(digitos(ctx.conversa?.telefone))) return { atuou: false, motivo: 'sem_telefone' };
    // Atendimento humano no painel ("Assumir conversa") silencia o vendedor só neste contato
    if (ctx.base44?.asServiceRole?.entities?.CRMBotPausa && await atendimentoManual(ctx.base44, ctx.conversa.id)) return { atuou: false, motivo: 'humano' };

    // Só conversa que começou como lead (recebeu boas-vindas): conversa pessoal sai aqui, sem esperar nada
    const bv = (await ctx.db.CRMMensagem.filter({ conversa_id: ctx.conversa.id, origem: 'sistema' }, 'created_date', 1))?.[0];
    const boasVindasPendente = Boolean(ctx.boasVindasPendente);
    if (!bv && !boasVindasPendente) return { atuou: false, motivo: 'nao_lead' };

    // Rajada: espera o cliente terminar de digitar; só a mensagem mais nova segue
    await (ctx.esperar || ((ms) => new Promise((r) => setTimeout(r, ms))))(ESPERA_RAJADA_MS);
    const msgs = (await ctx.db.CRMMensagem.filter({ conversa_id: ctx.conversa.id }, '-created_date', 40)) || [];
    const ultimaRecebida = msgs.find((m: any) => m.direcao === 'recebida');
    if (!ultimaRecebida || (ctx.messageId && ultimaRecebida.meta_message_id !== ctx.messageId)) return { atuou: false, motivo: 'mais_nova' };

    // Uma resposta automática por mensagem nova: cada saída é uma só (todas as ramificações abaixo
    // retornam depois de enviar) e o texto fixo não repete em 6 h (mandarUmaVez); a reentrega do
    // mesmo evento para no webhook (dedup pelo id da mensagem) e o orçamento já preparado para em
    // "ja_preparado". Resposta nossa a uma pergunta anterior não apaga a mensagem que chegou durante
    // a montagem: o gatilho novo continua sendo tratado.

    const bvRef = bv || { id: '__bv__', created_date: ctx.conversa.created_date || new Date().toISOString() };
    if (humanoAssumiu(msgs, bvRef.created_date)) return { atuou: false, motivo: 'humano' };

    // Etapa 1: só age com conteúdo NOVO do cliente; mensagem antiga é contexto, nunca pedido de novo
    const novas = mensagensNovas(msgs, bvRef, ultimaRecebida);
    if (!novas.length) return { atuou: false, motivo: 'sem_conteudo' };
    const textoNovo = novas.map((m: any) => String(m.conteudo)).join('\n');
    // Imagem/foto pedida pelo cliente (22/12/2026): só com pedido explícito (nunca por saudação,
    // preço ou lista) e antes de qualquer leitura de orçamento: uma resposta por mensagem.
    {
      const img = await atenderImagem(ctx, msgs, textoNovo);
      if (img) return img;
    }
    if (novas.every((m: any) => soCortesia(m.conteudo))) return { atuou: false, motivo: 'cortesia' };
    const ultimaNossa = msgs.find((m: any) => m.origem === 'sistema' && m.direcao === 'enviada' && m.status !== 'erro');
    const ultimaNossaTexto = String(ultimaNossa?.conteudo || '');
    const retiradaPendente = ultimaNossaTexto === MSG_CONFIRMAR_RETIRADA;
    const perguntaNossa = retiradaPendente ? MSG_CONFIRMAR_RETIRADA : (/^\s*1\.\s/.test(ultimaNossaTexto) ? ultimaNossaTexto : '');
    const pedimosDados = PEDIDOS_DE_DADO.includes(ultimaNossaTexto) || /^(Para eu montar|Me manda o CEP|Me manda o nome)/.test(ultimaNossaTexto) || Boolean(perguntaNossa);

    // Cadastro (Meus Clientes): CEP/CNPJ informados nesta mensagem, mesmo sem lista. Nada é enviado aqui.
    let cadastro: any = { clienteId: '', criou: false, atualizou: [], conflito: '', aviso: '', pedir: '', cepEntrega: '' };
    let clienteCadastro: any = null;
    try {
      cadastro = await atualizarCadastroDoContato(ctx.db, {
        ownerId: ctx.owner.id, conversa: ctx.conversa, telefone: ctx.conversa.telefone, texto: textoNovo,
        consultarCnpj: ctx.deps?.consultarCnpj, consultarCep: ctx.deps?.consultarCep
      });
      if (cadastro.clienteId) ctx.conversa.cliente_id = cadastro.clienteId;
      if (cadastro.conflito) {
        await registrarAlerta(ctx, `cadastro_conflito:${ctx.conversa.id}:${cadastro.conflito.slice(0, 60)}`, cadastro.conflito, 'info',
          `Cadastro do cliente: ${ctx.conversa.nome_contato || 'contato'} — nada foi sobrescrito`);
      }
    } catch (e) { console.error('[VENDEDOR] cadastro falhou', e); }
    // Cadastro existente do contato (conversa ligada ou mesmo telefone): evita duplicata e reaproveita os dados
    try { clienteCadastro = await clienteDoContato(ctx.db, ctx.owner.id, ctx.conversa, ctx.conversa.telefone); } catch (e) { console.error('[VENDEDOR] leitura do cadastro falhou', e); }

    // 1º contato: só sai do fluxo de saudação se o pedido já vier completo (aí a resposta útil é o orçamento)
    const draft = await lerPedidoAtivo(ctx);
    const ler = ctx.deps?.ler || (async (prompt: string) => {
      const ai: any = await invocarIA(ctx.base44, { prompt, response_json_schema: SCHEMA_LEAD });
      return typeof ai === 'string' ? JSON.parse(ai) : ai;
    });

    // Inclui a 1ª mensagem do lead (chega segundos ANTES das boas-vindas)
    const corte = new Date(quandoMs(bvRef) - 10 * 60000).toISOString().replace('Z', '');
    const doCliente = msgs.filter((m: any) => m.direcao === 'recebida' && String(m.created_date).replace('Z', '') >= corte).reverse()
      .map((m: any) => String(m.conteudo || '')).filter((t: string) => conteudoUtil(t)).slice(-25);
    if (!doCliente.length) return { atuou: false, motivo: 'sem_texto' };
    const textoCliente = doCliente.join('\n');
    const ultimaMensagem = draft ? novas.map((m: any) => String(m.conteudo || '')).join('\n') : textoCliente;
    const contexto = draft ? doCliente.slice(0, Math.max(0, doCliente.length - novas.length)).join('\n') : '(nenhuma)';

    const prompt = PROMPT_LEAD +
      (draft ? `\n\nRASCUNHO ATUAL (pedido): ${JSON.stringify(draft.pedido)}` : '') +
      (perguntaNossa ? `\n\nPERGUNTA QUE FIZEMOS AO CLIENTE (ele está respondendo agora): ${perguntaNossa}` : '') +
      `\n\nCONVERSA RECENTE:\n${contexto || '(nenhuma)'}\n\nÚLTIMA MENSAGEM DO DONO (aqui: o que o cliente escreveu, uma por linha):\n${ultimaMensagem}`;
    const pedido = await ler(prompt);
    if (!pedido) return { atuou: false, motivo: 'leitura_vazia' };
    const fonteItens = [textoCliente, draft ? JSON.stringify(draft.pedido?.itens || []) : ''].join(' ');
    pedido.itens = itensComOrigem(pedido.itens || [], fonteItens).ficam;
    pedido.cliente = { ...(pedido.cliente || {}), telefone: digitos(ctx.conversa.telefone), cliente_id_contato: ctx.conversa.cliente_id || clienteCadastro?.id || '' };
    pedido.frete_informado = -1;
    const cepTexto = (String(pedido.endereco || '') + ' ' + textoNovo).match(/\b\d{5}-?\d{3}\b/)?.[0];
    if (!pedido.cep_entrega && cepTexto) pedido.cep_entrega = digitos(cepTexto);
    if (cadastro.cepEntrega && !pedido.cep_entrega) pedido.cep_entrega = digitos(cadastro.cepEntrega);
    // Dados já cadastrados do contato: reaproveita sem duplicar e nunca sobrescreve o endereço fiscal (PJ)
    // com o CEP/endereço de entrega; CEP diferente do cadastrado fica como CEP de entrega.
    if (clienteCadastro) {
      const pj = digitos(clienteCadastro.cpf_cnpj).length === 14;
      const cepCad = digitos(clienteCadastro.cep);
      const cepInformado = digitos(pedido.cliente.cep);
      if (!digitos(pedido.cliente.cpf_cnpj)) pedido.cliente.cpf_cnpj = clienteCadastro.cpf_cnpj || '';
      if (!String(pedido.cliente.nome || '').trim()) pedido.cliente.nome = clienteCadastro.nome || '';
      if (cepInformado && cepInformado !== cepCad && (cepCad || pj)) pedido.cep_entrega = cepInformado;
      if (pedido.cep_entrega && cepCad && digitos(pedido.cep_entrega) === cepCad) pedido.cep_entrega = '';
      pedido.cliente.endereco = String(clienteCadastro.endereco || '').trim() || (pj ? '' : (pedido.endereco || pedido.cliente.endereco || ''));
      pedido.cliente.cidade = String(clienteCadastro.cidade || '').trim() || (pj ? '' : (pedido.cliente.cidade || ''));
      pedido.cliente.estado = String(clienteCadastro.estado || '').trim() || (pj ? '' : (pedido.cliente.estado || ''));
      pedido.cliente.cep = cepCad ? clienteCadastro.cep : (pj ? '' : (digitos(pedido.cliente.cep).length === 8 ? pedido.cliente.cep : ''));
      pedido.cliente.cliente_id_contato = clienteCadastro.id;
    } else {
      pedido.cliente.endereco = pedido.endereco || pedido.cliente?.endereco || '';
      if (!pedido.cep_entrega && digitos(pedido.cliente.cep).length !== 8 && cepTexto) pedido.cliente.cep = digitos(cepTexto);
    }

    // Retirada: só zera o frete com confirmação explícita do cliente (nunca por conta própria)
    const textoNorm = normalizar(textoNovo).trim();
    const ultimaLinhaNorm = normalizar(String(textoNovo || '').trim().split(/\n+/).pop() || '').trim();
    const confirmouRetirada = retiradaPendente && CONFIRMA_RETIRADA.test(ultimaLinhaNorm);
    const negouRetirada = retiradaPendente && NEGA_RETIRADA.test(ultimaLinhaNorm);
    const pediuRetirada = String(pedido.retirada || '').trim().toLowerCase() === 'retirada' || PEDIDO_RETIRADA.test(textoNorm) || String(draft?.pedido?.retirada || '') === 'retirada';
    pedido.retirada = negouRetirada ? '' : (pediuRetirada ? 'retirada' : '');
    pedido.retirada_confirmada = Boolean(!negouRetirada && (confirmouRetirada || (draft?.pedido?.retirada_confirmada && pedido.retirada === 'retirada')));

    // Sem itens, a pergunta tem de estar no que chegou agora. Com itens, uma pergunta feita junto da lista
    // segue pendente até ser avisada (a chave da dúvida impede aviso repetido).
    if (!pedido.itens.length && pedido.pergunta && !veioDe(pedido.pergunta, textoNovo)) pedido.pergunta = '';
    if (pedido.itens.length && !confirmouRetirada && !temNovidade(pedido, textoNovo, pedimosDados)) return { atuou: false, motivo: 'sem_novidade' };

    // Pedido de retirada sem confirmação: uma pergunta objetiva; nada de frete zerado por conta própria
    if (pedido.itens.length && pedido.retirada === 'retirada' && !pedido.retirada_confirmada) {
      const enviou = await mandarUmaVez(ctx, msgs, MSG_CONFIRMAR_RETIRADA);
      return { atuou: enviou, motivo: 'retirada_confirmar' };
    }

    let d: any = decidir(pedido, null);
    if (boasVindasPendente && d.acao !== 'montar') return { atuou: false, motivo: 'boas_vindas' };
    // O nome que o cliente já escreveu na mensagem não vira nova pergunta de nome
    const pedirCadastro = cadastro.pedir && !(String(pedido.cliente.nome || '').trim() && /nome/i.test(cadastro.pedir));
    if (d.acao === 'nada') {
      // Dado inválido/ambíguo (ex.: CNPJ que não valida): pergunta só o dado necessário
      if (pedirCadastro) return { atuou: await mandarUmaVez(ctx, msgs, cadastro.pedir), motivo: 'cadastro_pergunta' };
      return { atuou: false, motivo: 'nada' };
    }
    if (d.acao === 'humano') {
      const motivo = await escalar(ctx, msgs, d.motivos, `Pedido: (sem itens)`, !ehComercial(d.pergunta));
      return { atuou: motivo === 'escalou', motivo };
    }
    if (pedirCadastro) return { atuou: await mandarUmaVez(ctx, msgs, cadastro.pedir), motivo: 'cadastro_pergunta' };
    if (d.acao === 'pedir_lista') return { atuou: await mandarUmaVez(ctx, msgs, MSG_PEDIR_LISTA), motivo: 'pedir_lista' };
    if (d.acao === 'pedir_dados') {
      const txt = d.motivo === 'cep' ? MSG_PEDIR_CEP : d.motivo === 'endereco' ? perguntaCadastro(d.motivos) : MSG_PEDIR_DADOS;
      return { atuou: await mandarUmaVez(ctx, msgs, txt), motivo: 'pedir_dados' };
    }
    const itensTexto = (pedido.itens || []).map((i: any) => `${i.quantidade} ${i.descricao}`).join('; ');

    const montar = ctx.deps?.montar || ((p: any, anterior: any) => montarRascunho(ctx.base44, ctx.owner.id, p, anterior, textoCliente, { modoLead: true }));
    const r = await montar(pedido, draft, { modoLead: true });
    if (r?.cliente?.id && ctx.conversa.cliente_id !== r.cliente.id) {
      await ctx.db.CRMConversa.update(ctx.conversa.id, { cliente_id: r.cliente.id });
      ctx.conversa.cliente_id = r.cliente.id;
    }
    d = decidir(pedido, r);
    if (boasVindasPendente && d.acao !== 'enviar') return { atuou: false, motivo: 'boas_vindas' };
    // 16/12/2026 (Sr. Leo): passou os dados e a lista do que quer comprar → etapa "orcamento".
    if (d.acao !== 'pedir_dados' && pedido.itens.length) await pediuOrcamento(ctx.db, ctx.conversa);
    // Falta quantidade de item que tem correspondência: pergunta só a quantidade, sem travar o resto.
    if (r?.semQuantidade?.length) {
      const txt = perguntaQuantidade(r.semQuantidade);
      if (txt) return { atuou: await mandarUmaVez(ctx, msgs, txt), motivo: 'perguntou_quantidade' };
    }
    if (d.acao === 'pedir_dados') {
      const txt = d.motivo === 'cep' ? MSG_PEDIR_CEP : d.motivo === 'endereco' ? perguntaCadastro(d.motivos) : MSG_PEDIR_DADOS;
      return { atuou: await mandarUmaVez(ctx, msgs, txt), motivo: 'pedir_dados' };
    }
    if (d.acao === 'perguntar') {
      // Pergunta objetiva ao cliente (produto, peso, opção). Sem "recebi a lista / estou conferindo".
      const txt = d.perguntas.map((p: string, n: number) => `${n + 1}. ${p}`).join('\n');
      const enviou = await mandarUmaVez(ctx, msgs, txt);
      await registrarAlerta(ctx, `pergunta_cliente:${ctx.conversa.id}:${txt.slice(0, 60)}`, `Perguntamos ao cliente: ${txt}`, 'info',
        `Pergunta enviada a ${ctx.conversa.nome_contato || 'contato'}`);
      return { atuou: enviou, motivo: 'perguntou' };
    }
    if (d.acao !== 'enviar') {
      // Revisão do dono: nada vai ao cliente; alerta com o motivo (documento mascarado).
      const motivo = await escalar(ctx, msgs, d.motivos, `Pedido: ${itensTexto}`);
      return { atuou: motivo === 'escalou', motivo };
    }

    // ── Pedido completo: UM orçamento por versão, PDF nativo e retorno preparado ──
    const grav = ctx.deps?.gravar || ((rr: any, op: any) => gravar(ctx.base44, ctx.owner.id, rr, op));
    const { pedido: p, divergencias } = await grav(r, {
      observacoes: observacoesCliente(ctx.owner, r),
      origemCliente: 'Cadastrado pelo vendedor automático do CRM (lead do WhatsApp).'
    });
    if (divergencias?.length) { await escalar(ctx, msgs, [`Conferência do orçamento salvo falhou: ${divergencias.join('; ')}`], `Orçamento ${p?.numero_pedido}`); return { atuou: true, motivo: 'escalou' }; }
    const cli = (await ctx.db.Cliente.filter({ id: p.cliente_id }, '-created_date', 1))?.[0] || r.cliente;
    if (cli?.id && ctx.conversa.cliente_id !== cli.id) {
      await ctx.db.CRMConversa.update(ctx.conversa.id, { cliente_id: cli.id });
      ctx.conversa.cliente_id = cli.id;
    }
    if (cli?.id) await moverLeadParaOrcamento(ctx.db, ctx.owner.id, cli);

    const assinatura = assinaturaDoOrcamento(r, p);
    if (draft?.gravado_id === p.id && draft?.assinatura === assinatura) return { atuou: false, motivo: 'ja_preparado' };

    const legenda = legendaOrcamento(ctx.conversa.nome_contato || cli?.nome || '', p.numero_pedido, p.total, r.cliente?.cidade, r.cliente?.estado, Boolean(r.retirada_confirmada), r.nao_cotados);
    const resumoTexto = resumoDoOrcamento(r, p, legenda);

    // PDF nativo (sem preço de fornecedor nem nota interna)
    let bytes: Uint8Array | null = null;
    let erroPdf = '';
    let html = '';
    try {
      const logo = ctx.deps?.pdf ? String(ctx.owner?.logomarca || '') : await logoComoDataUrl(ctx.owner?.logomarca || '');
      html = montarHtmlPedido({
        pedido: p, user: { ...ctx.owner, logomarca: logo }, cliente: { ...cli, observacoes: '' }, tipo: 'orcamento', pesoTotal: r.peso_total,
        colors: CORES_PEDIDO_CSS, extraHead: scriptCores(logo, 'pedido')
      });
      bytes = await (ctx.deps?.pdf || ((h: string) => imprimirPdf(h, ctx.pdfCfg)))(html);
    } catch (e) { erroPdf = String((e as any)?.message || e); }

    // Envio automático (exceção aprovada em 23/12/2026): só orçamento completo, validado, com PDF
    // conferido contra o registro e sem divergência; ligado por padrão, desliga com ...=off.
    const auto = envioOrcamentoAutorizado(ctx);
    const completo = d.acao === 'enviar' && Boolean(r.pronto) && !divergencias?.length && Boolean(p?.id) && Number(p?.total) > 0;
    const conferenciaPdf = html ? conferirPdfComRegistro(html, p, cli, r) : ['PDF não gerado'];
    const podeEnviar = auto && completo && Boolean(bytes?.length) && !erroPdf && !conferenciaPdf.length;
    const jaTemEnvio = (await ctx.db.CRMMensagem.filter({ conversa_id: ctx.conversa.id, direcao: 'enviada', tipo: 'documento' }, '-created_date', 30) || []).some((m: any) =>
      m.origem === 'sistema' && String(m.conteudo || '').startsWith(`[PDF orçamento: ${p.numero_pedido}]`) && m.status !== 'erro');

    if (!podeEnviar) {
      // Nada sai: fora da exceção (aprovação manual) ou PDF com erro/divergente (revisão do dono).
      if (auto && completo) {
        const falta = [...(erroPdf ? ['PDF falhou: ' + erroPdf] : []), ...conferenciaPdf].filter(Boolean);
        await escalar(ctx, msgs, [`Orçamento ${p.numero_pedido} não enviado: ${falta.join('; ')}`], `Pedido: ${itensTexto}`);
      }
      await prepararRetorno(ctx, p, legenda, resumoTexto, cli, Boolean(bytes?.length));
      await salvarPedidoAtivo(ctx, r, p);
      if (erroPdf) console.error('[VENDEDOR] PDF do orçamento falhou', erroPdf);
      if (d.pergunta) await registrarAlerta(ctx, `pergunta_cliente:${ctx.conversa.id}:${d.pergunta.slice(0, 60)}`, `Pergunta do cliente junto da lista: "${d.pergunta}"`, 'info', `Pergunta do cliente: ${ctx.conversa.nome_contato || 'contato'}`);
      return { atuou: true, motivo: auto && completo ? 'revisao_pdf' : 'orcamento_preparado' };
    }

    // Registra o pedido ativo ANTES do envio: reentrega/retomada não reenvia nem reprocessa fila.
    await salvarPedidoAtivo(ctx, r, p);
    if (jaTemEnvio) return { atuou: false, motivo: 'ja_enviado' };

    const pendente = await ctx.db.CRMMensagem.create({
      owner_id: ctx.owner.id, conversa_id: ctx.conversa.id, telefone: ctx.conversa.telefone || '',
      direcao: 'enviada', tipo: 'documento', conteudo: `[PDF orçamento: ${p.numero_pedido}]\n${legenda}`, status: 'pendente',
      meta_message_id: '', erro: '', origem: 'sistema'
    });
    let env: any = { ok: false, id: '', error: '', incerto: false };
    try { env = await ctx.enviarPdf(bytes!, `Orçamento ${p.numero_pedido}.pdf`, legenda); } catch (e) { env = { ok: false, id: '', error: String((e as any)?.message || e), incerto: true }; }
    const incerto = Boolean(env.incerto);
    await ctx.db.CRMMensagem.update(pendente.id, {
      status: env.ok ? 'enviada' : incerto ? 'pendente' : 'erro', meta_message_id: env.id || '', erro: env.error || ''
    });
    if (env.ok) await ctx.db.CRMConversa.update(ctx.conversa.id, { ultima_mensagem: legenda.slice(0, 200), ultima_interacao: new Date().toISOString() });

    if (env.ok) {
      await ctx.db.CRMAlerta.create({
        owner_id: ctx.owner.id, tipo: 'duvida', gravidade: 'info', status: 'aberto', whatsapp_status: 'so_painel',
        chave: `orcamento_enviado:${p.id}`, conversa_id: ctx.conversa.id, ref_id: p.id,
        titulo: `Vendedor automático enviou o orçamento ${p.numero_pedido} (${brl(p.total)}) para ${ctx.conversa.nome_contato || 'o lead'}`,
        detalhe: [r.composicoes?.length && 'Composição: ' + r.composicoes.join('; '), r.suposicoes?.length && 'Suposições: ' + r.suposicoes.join(' '),
          r.ressalvas?.length && 'Ressalvas: ' + r.ressalvas.join(' '), r.padroes?.length && 'Padrão: ' + r.padroes.join('; '), `Frete: ${r.frete_origem}`].filter(Boolean).join(' | ').slice(0, 1500)
      });
      if (d.pergunta) await escalar(ctx, msgs, [`Pergunta do cliente (o orçamento já foi enviado): "${d.pergunta}"`], '');
      return { atuou: true, motivo: 'orcamento_pdf' };
    }

    // PDF não confirmou: incerto mantém "pendente" (verifica status antes de qualquer nova tentativa);
    // falha definitiva fica "erro". Nos dois casos NÃO manda texto às cegas nem reenvia: vai para o painel.
    await ctx.db.CRMAlerta.create({
      owner_id: ctx.owner.id, tipo: 'duvida', gravidade: incerto ? 'info' : 'grave', status: 'aberto', whatsapp_status: 'so_painel',
      chave: `orcamento_pdf_falhou:${p.id}`, conversa_id: ctx.conversa.id, ref_id: p.id,
      titulo: incerto
        ? `Envio do orçamento ${p.numero_pedido} ficou incerto (verificar status antes de tentar de novo)`
        : `Orçamento ${p.numero_pedido} não saiu (falha no envio do PDF)`,
      detalhe: `Erro: ${String(env.error || '').slice(0, 200)}. Nada foi reenviado; o PDF está no painel (Orçamentos).`
    });
    await prepararRetorno(ctx, p, legenda, resumoTexto, cli, true);
    return { atuou: false, motivo: incerto ? 'envio_incerto' : 'erro_envio' };
  } catch (e) {
    console.error('[VENDEDOR] falhou', e);
    return { atuou: false, motivo: 'erro' };
  }
}

const CORES_PEDIDO: Record<string, string> = {
  primary: '#1e3a5f', primaryDark: '#0f172a', secondary: '#16a34a', light: '#eff6ff', lightBorder: '#bfdbfe', textOnPrimary: '#ffffff'
};
export const CORES_PEDIDO_CSS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(CORES_PEDIDO).map(([k, v]) => [k, `var(--pf-${k}, ${v})`])),
  // o layout usa "<cor>40" (transparência em hex), que não funciona com var(): mesma cor a 25%
  lightBorderAlpha: 'color-mix(in srgb, var(--pf-lightBorder, #bfdbfe) 25%, transparent)'
};