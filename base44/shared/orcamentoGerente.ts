// ─── Orçamento assistido (só modo gerente: dono do 8509 ou revendedor verificado) ─
// Spec do agente CRM, seção 5 (item 009 da fila, decisão do dono em 20/10):
//  - CNPJ → consulta pública (BrasilAPI) ANTES de perguntar; cliente cadastrado/completado
//    automaticamente, nunca duplicado (por CNPJ ou telefone);
//  - itens por composição (faixa de peso, kit com suporte, regra do óbvio), preço sempre
//    o da vitrine/painel (SupplierProduct via computeStorePrice);
//  - frete pela MESMA regra do painel (sugerirFrete de shared/freteCrm.js com TabelaFrete);
//  - grava UMA vez quando o pedido está completo, sem comando "grava"; ajuste depois disso
//    atualiza o MESMO orçamento (não cria outro);
//  - só pergunta o que falta, numerado, com a opção sugerida.
//
// Travas que continuam:
//  - a IA só interpreta o pedido (texto → JSON). Produto, preço, frete e total são do código;
//  - NUNCA envia nada ao cliente e NUNCA converte em pedido (status fica "pendente");
//  - preco_fabricante nunca é lido; links só em app.placefit.com.br.
// Escritas possíveis: Cliente.create/update (cadastro pelo CNPJ) e Pedido.create/update
// (tipo orçamento, status pendente).

import { carregarCatalogo, normalizar, palavrasDe, pesoPeloNome } from './catalogoRespondedor.ts';
import { comporPedido } from './composicaoOrcamento.ts';
import { consultarCnpj, consultarCep } from './cnpjPublico.ts';
import { chaveTelefone } from './cadastroCliente.ts';
import { formatarCep } from './documentoCliente.ts';
import { sugerirFrete, resolverUF } from './freteCrm.js';
import { invocarIA } from './iaComRetry.ts';
import { moverLeadParaOrcamento } from './funilCrm.js';
import { proximoNumeroOrcamento } from './numeroOrcamento.js';

const VALIDADE_MIN = 30;
// Link do painel: abre o orçamento já na visualização (mesmo botão de PDF do painel)
const painelUrl = () => {
  const url = String((globalThis as any).Deno?.env.get('PAINEL_URL') || '').trim().replace(/\/$/, '');
  return url && !/base44/i.test(url) ? url : 'https://app.placefit.com.br';
};

const CONFIRMA = /^(grava|gravar|grave|confirma|confirmo|confirmado|confirmar|pode gravar|pode confirmar|pode salvar|salva|ok,? grava|sim,? grava|sim,? pode gravar)\b/;
const CANCELA = /^(cancela|cancelar|descarta|descartar|esquece|apaga o rascunho|deixa pra la)\b/;
// Cumprimento sozinho não precisa do interpretador
const SO_CUMPRIMENTO = /^(oi|ola|opa|e ai|eai|bom dia|boa tarde|boa noite|tudo bem|tudo bom|blz|beleza|valeu|obrigad[oa]|ok)( [a-z]+)?$/;

// ── Conferência e PDF na conversa do dono (24/11/2026) ──
/**
 * Pedido curto de PDF ("manda o pdf", "pdf do ORC-123", "pdf do ORC- Ricardo Fornasieri - +54 9 11 4048-1277").
 * Mensagem com itens segue para o interpretador. Nome novo (16/12/2026): tudo depois de "ORC- " é o nome.
 */
export function pedidoDePdf(texto: string): { pediu: boolean; numero: string; paraCliente: boolean } {
  const bruto = String(texto || '').trim();
  const antigo = (bruto.match(/\bORC-?\s?(\d{6,})\b/i) || ['', ''])[1];
  const novo = antigo ? '' : ((bruto.match(/\bORC-\s+(\S.*)$/i) || ['', ''])[1]).trim();
  const resto = antigo ? bruto.replace(/\bORC-?\s?\d{6,}\b/ig, ' ') : novo ? bruto.replace(/\bORC-\s+\S.*$/i, ' ') : bruto;
  const t = normalizar(resto);
  const pediu = /\bpdf\b/.test(t) && t.length <= 60 && !/\d/.test(t) && !/\b(nao|sem|depois)\b/.test(t);
  const numero = antigo ? `ORC-${antigo}` : novo ? `ORC- ${novo}` : '';
  return { pediu, numero, paraCliente: /\b(cliente|ele|ela)\b/.test(t) };
}

/** Acha o orçamento citado: nome exato ou, no formato novo, o nome mais longo que abre o texto citado. */
async function acharOrcamentoCitado(db: any, tenantId: string, numero: string) {
  const exato = (await db.Pedido.filter({ numero_pedido: numero, fornecedor_id: tenantId }, '-created_date', 1))?.[0];
  if (exato || !/^ORC- /.test(numero)) return exato || null;
  const chave = (s: string) => normalizar(s).replace(/[^a-z0-9]+/g, ' ').trim();
  const citado = chave(numero);
  const recentes = (await db.Pedido.filter({ fornecedor_id: tenantId, tipo: 'orcamento' }, '-created_date', 500)) || [];
  return recentes
    .filter((p: any) => /^ORC- /.test(String(p.numero_pedido || '')) && (citado + ' ').startsWith(chave(p.numero_pedido) + ' '))
    .sort((a: any, b: any) => String(b.numero_pedido).length - String(a.numero_pedido).length)[0] || null;
}

/**
 * Resposta que SÓ confirma a conferência: "1. Sim 2. Sim", "tudo certo". Devolve o que foi confirmado;
 * null quando a mensagem traz qualquer outra coisa (troca, item, dúvida): aí o interpretador lê.
 */
export function confirmados(texto: string, pendentes: string[]): string[] | null {
  if (!pendentes?.length) return null;
  const t = normalizar(texto).replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(sim )?(tudo certo|tudo ok|esta tudo certo|ta tudo certo|pode seguir|conferido|confere|todos sim|sim para todos|sim)$/.test(t)) {
    return t === 'sim' && pendentes.length > 1 ? null : [...pendentes];
  }
  if (!/^(\d{1,2} (sim|ok|certo|confere) ?(e )?)+$/.test(t + ' ')) return null;
  const ns = [...t.matchAll(/(\d{1,2}) (?:sim|ok|certo|confere)\b/g)].map((m) => Number(m[1]));
  if (!ns.length || ns.some((n) => n < 1 || n > pendentes.length)) return null;
  return pendentes.filter((_, i) => ns.includes(i + 1));
}

const digitos = (s: string) => String(s || '').replace(/\D/g, '');
const brl = (v: number) => 'R$ ' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (v: number) => String(Number(v)).replace('.', ',');
const r2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100;

export const SCHEMA_PEDIDO = {
  type: 'object',
  properties: {
    acao: { type: 'string', enum: ['consulta', 'orcamento'] },
    cliente: {
      type: 'object',
      properties: {
        cpf_cnpj: { type: 'string' }, nome: { type: 'string' }, email: { type: 'string' }, endereco: { type: 'string' }, cidade: { type: 'string' },
        estado: { type: 'string' }, telefone: { type: 'string' }, cep: { type: 'string' }
      },
      required: ['cpf_cnpj', 'nome', 'cidade', 'estado', 'telefone', 'cep']
    },
    cep_entrega: { type: 'string' },
    itens: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          descricao: { type: 'string' }, quantidade: { type: 'number' },
          quantidade_informada: { type: 'boolean' }, unidade_pedida: { type: 'string' },
          // Ficha do item (item 020): o código casa por tipo + peso + variação com ela
          tipo: { type: 'string' },
          pesos_kg: { type: 'array', items: { type: 'number' } },
          por_par: { type: 'boolean' },
          composicao: {
            type: 'array',
            items: { type: 'object', properties: { quantidade: { type: 'number' }, peso_kg: { type: 'number' } }, required: ['quantidade', 'peso_kg'] }
          },
          comprimento_m: { type: 'number' },
          capacidade_kg: { type: 'number' }, capacidade_pares: { type: 'number' }, capacidade_barras: { type: 'number' },
          armazena: { type: 'array', items: { type: 'string' } },
          requisitos: { type: 'array', items: { type: 'string' } },
          preferencias: { type: 'array', items: { type: 'string' } }
        },
        required: ['descricao', 'quantidade', 'quantidade_informada', 'unidade_pedida', 'tipo', 'pesos_kg', 'por_par', 'composicao',
          'comprimento_m', 'capacidade_kg', 'capacidade_pares', 'capacidade_barras', 'armazena', 'requisitos', 'preferencias']
      }
    },
    frete_informado: { type: 'number' }
  },
  required: ['acao', 'cliente', 'cep_entrega', 'itens', 'frete_informado']
};

export const PROMPT_PARSER = `Você interpreta mensagens do dono de uma revenda de equipamentos de academia.
Decida "acao":
- "orcamento": ele quer CRIAR ou AJUSTAR um orçamento, mesmo sem a palavra "orçamento" (ex.: "faz um orçamento
  pro cliente X de 10 anilhas...", "cota pro CNPJ 12.345.678/0001-90 um kit de halter", "quanto fica 6 anilhas de
  20 pro cliente Y com frete", "troca o de 2kg por 30", "a cidade é Vitória/ES", "o frete é 300", "1. Sim 2. Sim").
- "consulta": qualquer outra coisa (perguntas sobre orçamentos já feitos, leads, números, conversa).

A ÚLTIMA MENSAGEM pode juntar várias mensagens seguidas do dono (uma por linha, às vezes encaminhadas de um
cliente): trate tudo como UM pedido só — nome, endereço, CEP, CNPJ e itens espalhados nas linhas se completam.

Se existe RASCUNHO ATUAL e a mensagem fala do orçamento, dos itens, dos produtos, do cliente ou do frete — mesmo
de forma vaga — a acao é "orcamento". Frase vaga não escolhe opção.

Quando for "orcamento", devolva o pedido COMPLETO já atualizado: o RASCUNHO ATUAL (se houver) com as mudanças da mensagem.
- cliente: só o que foi dito (CNPJ/CPF, nome/razão social, email, endereço, cidade, estado em sigla UF, telefone, CEP). Não informado = "".
  cpf_cnpj só recebe números de documento (11 ou 14 dígitos, com ou sem pontuação). Código de produto
  (tem letras, ex.: "ANI-N062", "ASP20", "KHSI110S") NUNCA é CPF/CNPJ: ele vai na descricao do item a que se refere.
- cep_entrega: só se ele disse que a entrega é em OUTRO lugar (CEP diferente do cliente); senão "".
- itens: SOMENTE os da ÚLTIMA MENSAGEM e do RASCUNHO ATUAL. A CONVERSA RECENTE é só contexto: nunca copie
  itens dela. Se a última mensagem traz uma lista de itens própria (pedido novo, licitação), ela SUBSTITUI os
  itens do rascunho.
- Liste TODOS os itens pedidos, inclusive máquinas, cardio e aparelhos que você acha que não existem no catálogo:
  o sistema decide o que cotar e lista o resto como "não cotado". Nunca omita item.
- Acessório citado DENTRO da descrição de outro item ("presilhas incluídas", "conjunto básico de puxadores",
  "barra e puxador incluídos") NÃO vira item próprio.
- itens: um por produto pedido. descricao = o produto como ele falou, SEM a quantidade (tipo, acabamento, peso, medida).
  - Faixa de pesos ("dumbbell montado de 12 a 20kg"): mantenha a faixa na descricao ("dumbbell montado 12 a 20 kg");
    o sistema monta a composição peso a peso. Não expanda você mesmo.
  - Kit ("kit de halter sextavado injetado de 1 a 10"): mantenha "kit" e a faixa na descricao.
  - Suporte pedido junto ("mais suporte para 10 pares"): item separado, descricao "suporte para 10 pares".
  - Se ele diz "20 de 2kg" logo depois de "10 anilhas vazadas injetadas 10kg", a descricao é "anilha vazada injetada 2kg".
  - quantidade = número dito; se não disse, quantidade 1 e quantidade_informada false. "10 pares de cada" = 10.
    Em lista de licitação, a quantidade vem no fim do item ("2 Unidade" = 2, "1 Kit" = 1): é informada.
  - unidade_pedida = a unidade que ele usou ("un", "m", "m2", "par", "kg"...), "" se não disse.
- FICHA de cada item (vazio = [] , 0 ou "" quando não dito; nunca invente):
  - tipo: o produto em uma palavra no singular ("halter", "anilha", "kettlebell", "barra", "suporte", "kit",
    "banco", "esteira", "bicicleta", "leg press", "eletroestimulador"...). Kit vendido como kit = "kit".
  - pesos_kg: SOMENTE quando os pesos são LISTADOS um a um ("2, 4, 6, 8 e 10 kg", "6, 8, 10, 12, 16 e 20 kg").
    Faixa "de X a Y" fica só na descricao, com pesos_kg [].
  - por_par: true quando a quantidade por peso é em PARES ("10 pares nos pesos de 2 a 20": um par de cada peso).
  - composicao: quantidade por peso quando ele diz ("4 unidades de 5 kg, 6 de 10 kg" → [{4,5},{6,10}]).
  - comprimento_m: comprimento em metros ("2,20 m" → 2.2).
  - capacidade_kg / capacidade_pares / capacidade_barras: o mínimo exigido de um SUPORTE ("para os 20 halteres" →
    capacidade_pares 10; "conjunto de 220 kg de anilhas" → capacidade_kg 220; "pelo menos quatro barras" → 4).
    Para outros produtos, 0.
  - armazena: o que um suporte guarda ("halter", "anilha", "barra", "kettlebell"); [] se não for suporte.
  - requisitos: características OBRIGATÓRIAS que mudam o produto e aparecem em nome de produto: "olimpica" (barra
    ou anilha olímpica / furo de 50 mm), "w|ez" (barra curva W ou EZ; use | para alternativas), "inox". Nunca
    "reta", "simples", capacidade ou exigência que não é nome de produto.
  - preferencias: materiais/acabamentos aceitos ("emborrachado", "pintado", "cromado"); o que vem com "ou
    equivalente" é preferência, não requisito.
- Respostas às PERGUNTAS QUE FIZEMOS (ex.: "1. Sim 2. Não"): "Sim" aceita a opção sugerida — copie o texto entre
  aspas depois de "Usar" naquela pergunta como a nova descricao do item (mantenha a quantidade). "Não" mantém o item
  como estava. Se ele escolheu outra opção listada, use o NOME EXATO dela.
- frete_informado: valor em reais se ele disse o frete; -1 se não disse (mantenha o do rascunho, se houver).

REGRAS DO ORÇAMENTO (valem em toda mensagem):
- Fonte única: o orçamento é o pedido original + TODAS as correções já dadas na conversa. Remonte sempre o pedido
  COMPLETO (RASCUNHO ATUAL + correções), nunca só o que veio na última mensagem.
- Correção confirmada vale até alguém mudar: nunca volte um item, peso, acabamento, furo ou quantidade ao valor
  anterior por conta própria. Só muda o que a mensagem mandar mudar; o resto fica exatamente como estava.
- Item confirmado não some: ao ajustar um item, mantenha todos os outros. Item sem correspondência no catálogo vira
  pergunta numerada, nunca é apagado em silêncio.
- Furação olímpica: se QUALQUER anilha ou barra do pedido é olímpica (furo de 50 mm), então TODAS as anilhas e barras
  são olímpicas — inclusive barra de 1,5 m e barra W/EZ, com requisitos ["olimpica"] em cada uma. Não misture furo
  padrão com olímpico, salvo se o cliente pedir furo padrão explicitamente naquele item.
- Par não é unidade: o preço é por unidade. "10 pares" = 20 unidades — marque por_par true e mantenha a quantidade
  em pares (o sistema dobra na conta).
- Acessórios (puxadores, presilhas, suportes): ofereça as opções uma vez, numeradas; escolhida uma, aplique-a. Nunca
  diga que não existe no catálogo algo que você mesmo já ofereceu.

Nunca invente produto, cliente nem valor. Quando for "consulta", devolva cliente vazio, cep_entrega "", itens [] e frete_informado -1.`;

// Treinar o Léo V1 (só 8509): o bloco REGRAS DO ORÇAMENTO vem das regras publicadas (escopo orçamento).
// PROMPT_PARSER não muda: o vendedor do 7206 (PROMPT_LEAD) continua com o texto fixo.
const CAB_REGRAS_ORC = 'REGRAS DO ORÇAMENTO (valem em toda mensagem):\n';
const INICIO_REGRAS_ORC = PROMPT_PARSER.indexOf(CAB_REGRAS_ORC) + CAB_REGRAS_ORC.length;
const FIM_REGRAS_ORC = PROMPT_PARSER.indexOf('\n\nNunca invente produto, cliente nem valor.');
export const REGRAS_ORCAMENTO_FIXAS = PROMPT_PARSER.slice(INICIO_REGRAS_ORC, FIM_REGRAS_ORC);
/** Prompt do interpretador com as regras de orçamento dadas; null = PROMPT_PARSER exatamente como está. */
export const parserComRegras = (regras: string | null | undefined) =>
  (regras === null || regras === undefined ? PROMPT_PARSER : PROMPT_PARSER.slice(0, INICIO_REGRAS_ORC) + regras + PROMPT_PARSER.slice(FIM_REGRAS_ORC));

/** Item cujas palavras (pelo menos metade) não aparecem na mensagem nem no rascunho veio de outro lugar. */
export function itensComOrigem(itens: any[], fonte: string) {
  const toks = normalizar(fonte).split(' ');
  const ficam: any[] = [];
  const fora: string[] = [];
  for (const it of itens) {
    const ps = palavrasDe(it?.descricao || '');
    const achadas = ps.filter((p) => toks.some((w) => w.startsWith(p) || (w.length >= 4 && p.startsWith(w)))).length;
    if (!ps.length || achadas * 2 >= ps.length) ficam.push(it);
    else fora.push(String(it.descricao));
  }
  return { ficam, fora };
}

// ── Rascunho / último orçamento gravado, na conversa do dono ─────────────────
/** Uma linha sobre o rascunho, para a consulta do gerente não inventar nada. */
export function statusRascunho(conversa: any): string {
  const a = lerRascunho(conversa);
  if (!a?.r) return 'nenhum';
  if (a.vencido) return 'havia um, mas venceu (30 min)';
  if (a.r.gravado_numero) return `orçamento ${a.r.gravado_numero} GRAVADO (pendente, total ${brl(a.r.total)}); ajustes nos próximos ${VALIDADE_MIN} min atualizam esse mesmo orçamento. Nada foi enviado ao cliente.`;
  return `aberto, NÃO gravado, faltando: ${(a.r.perguntas || []).join(' | ')}`;
}

function lerRascunho(conversa: any) {
  try {
    const r = JSON.parse(String(conversa?.rascunho_orcamento || ''));
    const em = new Date(conversa?.rascunho_orcamento_em || 0).getTime();
    return { r, vencido: Date.now() - em > VALIDADE_MIN * 60000 };
  } catch {
    return null;
  }
}

async function salvarRascunho(base44: any, conversa: any, r: any) {
  await base44.asServiceRole.entities.CRMConversa.update(conversa.id, {
    rascunho_orcamento: r ? JSON.stringify(r) : '',
    rascunho_orcamento_em: r ? new Date().toISOString() : null
  });
}

// ── Cliente (5.1) ────────────────────────────────────────────────────────────
async function clientesDoTenant(db: any, tenantId: string) {
  let todos: any[] = [];
  for (let skip = 0; skip < 5000; skip += 500) {
    const lote = await db.Cliente.filter({ fornecedor_id: tenantId }, '-created_date', 500, skip);
    todos = todos.concat(lote || []);
    if (!lote || lote.length < 500) break;
  }
  return todos;
}

const vazio = (v: any) => !String(v || '').trim();

/**
 * Acha, cadastra ou completa o cliente. Com CNPJ, consulta a base pública antes de
 * qualquer pergunta; nunca pergunta o que a consulta devolve e nunca duplica.
 */
async function resolverCliente(base44: any, tenantId: string, pedido: any, somenteLeitura = false) {
  const db = base44.asServiceRole.entities;
  // B1: código de produto (tem letra, ex.: ANI-N062) nunca é tratado como CPF/CNPJ
  const docBruto = /[a-z]/i.test(String(pedido?.cpf_cnpj || '')) ? '' : String(pedido?.cpf_cnpj || '').trim();
  pedido = { ...pedido, cpf_cnpj: docBruto };
  const doc = digitos(docBruto);
  const nome = String(pedido?.nome || '').trim();
  const tel = chaveTelefone(pedido?.telefone || '');
  const perguntas: string[] = [];
  const ressalvas: string[] = [];

  if (doc && doc.length !== 11 && doc.length !== 14) {
    perguntas.push(`O CPF/CNPJ "${pedido.cpf_cnpj}" não tem 11 nem 14 dígitos. Qual é o certo?`);
    return { cliente: null, perguntas, ressalvas };
  }

  const todos = await clientesDoTenant(db, tenantId);
  const contatoVinculado = String(pedido?.cliente_id_contato || '');
  let contato = (contatoVinculado && todos.find((c) => c.id === contatoVinculado)) || null;
  if (contato && tel && chaveTelefone(contato.telefone) && chaveTelefone(contato.telefone) !== tel) contato = null;
  if (!contato && tel) contato = todos.find((c) => chaveTelefone(c.telefone) === tel) || null;
  const fiscal = doc ? todos.find((c) => digitos(c.cpf_cnpj) === doc) || null : null;
  let existente = contato || fiscal;
  if (!somenteLeitura && tel && fiscal && contato && fiscal.id !== contato.id && chaveTelefone(fiscal.telefone) !== tel) {
    await db.Cliente.update(fiscal.id, { telefone: digitos(pedido.telefone) });
  }
  if (!existente && !doc && nome) {
    const alvo = normalizar(nome);
    const achados = todos.filter((c) => normalizar(c.nome).includes(alvo));
    if (achados.length === 1) existente = achados[0];
    if (achados.length > 1) {
      perguntas.push(`Achei ${achados.length} clientes com "${nome}". Usar "${achados[0].nome}"${achados[0].cpf_cnpj ? ` (${achados[0].cpf_cnpj})` : ''}? ` +
        `Outros: ${achados.slice(1, 5).map((c) => `${c.nome}${c.cpf_cnpj ? ' (' + c.cpf_cnpj + ')' : ''}`).join('; ')}.`);
      return { cliente: null, perguntas, ressalvas };
    }
  }
  if (!existente && !doc && !nome) {
    perguntas.push('Pra qual cliente? Manda o CNPJ (eu puxo o cadastro na Receita) ou o nome.');
    return { cliente: null, perguntas, ressalvas };
  }

  // Consulta pública: só CNPJ, e só se ainda falta algum dado do cadastro
  let publico: any = null;
  const faltaDado = (c: any) => !c || vazio(c.nome) || vazio(c.endereco) || vazio(c.cidade) || vazio(c.estado) || vazio(c.cep);
  const documentoMudou = Boolean(doc && existente && digitos(existente.cpf_cnpj) !== doc);
  if (doc.length === 14 && (documentoMudou || faltaDado(existente))) publico = await consultarCnpj(doc);
  if (publico?.numero_ausente) ressalvas.push('Endereço do CNPJ sem número (número ausente).');

  const obsCnpj = publico
    ? [publico.razao_social && `Razão social: ${publico.razao_social}.`, publico.nome_fantasia && `Fantasia: ${publico.nome_fantasia}.`, publico.numero_ausente && 'Endereço: número ausente.', publico.telefone && `Telefone da Receita: ${publico.telefone}.`].filter(Boolean).join(' ')
    : '';

  if (existente) {
    // Dados informados pelo cliente atualizam o cadastro do CRM. O telefone permanece
    // sempre o WhatsApp que originou o contato; telefone da Receita nunca o substitui.
    const patch: Record<string, string> = {};
    if (doc) patch.cpf_cnpj = doc;
    if (tel) patch.telefone = digitos(pedido.telefone);
    const nomeAtualizado = nome || (vazio(existente.nome) ? publico?.razao_social : '');
    if (nomeAtualizado) patch.nome = nomeAtualizado;
    if (String(pedido?.email || '').trim()) patch.email = String(pedido.email).trim();
    const endereco = publico?.endereco || String(pedido?.endereco || '').trim();
    const cidade = String(pedido?.cidade || publico?.cidade || '').trim();
    const estado = String(pedido?.estado || publico?.estado || '').trim();
    const cep = digitos(pedido?.cep || publico?.cep || '');
    if (endereco) patch.endereco = endereco;
    if (cidade) patch.cidade = cidade;
    if (estado) patch.estado = estado;
    if (cep) patch.cep = formatarCep(cep) || cep;
    if (obsCnpj && !String(existente.observacoes || '').includes(obsCnpj)) {
      patch.observacoes = [String(existente.observacoes || '').trim(), `Consulta pública do CNPJ: ${obsCnpj}`].filter(Boolean).join('\n');
    }
    if (!somenteLeitura && Object.keys(patch).length) await db.Cliente.update(existente.id, patch);
    const c = { ...existente, ...patch };
    if (vazio(c.estado) && !publico && doc.length === 14) ressalvas.push('Consulta pública do CNPJ indisponível agora; cadastro não foi completado.');
    return {
      cliente: {
        id: c.id, nome: c.nome, cpf_cnpj: c.cpf_cnpj || pedido?.cpf_cnpj || '', email: c.email || '', telefone: c.telefone || '', endereco: c.endereco || '', cidade: c.cidade || '', estado: c.estado || '',
        cep: c.cep || '', fantasia: publico?.nome_fantasia || '', situacao: Object.keys(patch).length ? 'atualizado' : 'existente'
      },
      perguntas, ressalvas
    };
  }

  if (publico) {
    if (somenteLeitura) {
      return {
        cliente: { id: '', nome: publico.razao_social || nome, cpf_cnpj: docBruto, email: pedido?.email || '', telefone: digitos(pedido?.telefone) || '', endereco: pedido?.endereco || publico.endereco || '', cidade: pedido?.cidade || publico.cidade || '', estado: pedido?.estado || publico.estado || '', cep: formatarCep(pedido?.cep || publico.cep || '') || digitos(pedido?.cep || publico.cep || ''), fantasia: publico.nome_fantasia || '', situacao: 'novo' },
        perguntas, ressalvas
      };
    }
    const c = await db.Cliente.create({
      fornecedor_id: tenantId,
      nome: publico.razao_social,
      cpf_cnpj: pedido.cpf_cnpj,
      email: pedido?.email || '',
      // Item 022c: telefone do cliente é o do contato; o da Receita fica só nas observações
      telefone: digitos(pedido?.telefone) || '',
      endereco: pedido?.endereco || publico.endereco,
      cidade: pedido?.cidade || publico.cidade,
      estado: pedido?.estado || publico.estado,
      cep: formatarCep(pedido?.cep || publico.cep || '') || digitos(pedido?.cep || publico.cep || ''),
      ativo: true,
      observacoes: `Cadastrado pelo WhatsApp (modo gerente) a partir da consulta pública do CNPJ.${obsCnpj ? ' ' + obsCnpj : ''}`
    });
    return {
      cliente: { id: c.id, nome: c.nome, cpf_cnpj: c.cpf_cnpj, email: c.email || '', telefone: c.telefone, endereco: c.endereco, cidade: c.cidade, estado: c.estado, cep: c.cep, fantasia: publico.nome_fantasia, situacao: 'criado' },
      perguntas, ressalvas
    };
  }

  // Sem consulta pública (CPF, CNPJ fora do ar ou só nome): aproveita o cadastro fiscal do tenant
  const novo: any = { id: '', nome, cpf_cnpj: pedido?.cpf_cnpj || '', email: pedido?.email || '', telefone: digitos(pedido?.telefone) || '', endereco: pedido?.endereco || '', cidade: pedido?.cidade || '', estado: pedido?.estado || '', cep: pedido?.cep || '', situacao: 'novo' };
  if (doc) {
    try {
      const fiscais = await db.ClienteFiscal.filter({ tenant_id: tenantId }, '-created_date', 500);
      const f = (fiscais || []).find((x: any) => digitos(x.cpf_cnpj) === doc);
      if (f) {
        novo.nome = novo.nome || f.nome_razao_social || f.nome_fantasia || '';
        novo.cidade = novo.cidade || f.cidade || '';
        novo.estado = novo.estado || f.estado || '';
        novo.telefone = novo.telefone || f.telefone || f.whatsapp || '';
      }
    } catch (_) { /* segue sem o fiscal */ }
    if (doc.length === 14) ressalvas.push('Consulta pública do CNPJ indisponível agora.');
  }
  if (!novo.estado && novo.cep) {
    const cep = await consultarCep(novo.cep);
    if (cep) { novo.cidade = novo.cidade || cep.cidade; novo.estado = cep.estado; }
  }
  const faltam = [!novo.nome && 'nome/razão social', !novo.estado && 'cidade/UF ou CEP'].filter(Boolean);
  if (faltam.length) perguntas.push(`Cliente novo, sem cadastro público. Me passa: ${faltam.join(', ')}.`);
  // Não espera o orçamento ficar pronto para registrar os dados do contato no CRM.
  if (!somenteLeitura && !novo.id && novo.nome && tel) {
    const c = await db.Cliente.create({
      fornecedor_id: tenantId, nome: novo.nome, cpf_cnpj: novo.cpf_cnpj, email: novo.email || '',
      telefone: digitos(pedido?.telefone), endereco: novo.endereco || '',
      cidade: novo.cidade || '', estado: novo.estado || '', cep: formatarCep(novo.cep || '') || digitos(novo.cep || ''),
      ativo: true, observacoes: 'Cadastro iniciado a partir de dados informados no WhatsApp.'
    });
    novo.id = c.id;
  }
  return { cliente: novo, perguntas, ressalvas };
}

// ── Montagem (determinística) ────────────────────────────────────────────────

/**
 * Regra 5: sanidade das quantidades antes de gravar. Cada quantidade tem que existir no pedido
 * (ou no rascunho anterior) e o total não pode explodir em relação ao rascunho. O que divergir
 * NÃO é gravado: vira pergunta numerada com a divergência.
 */
export function sanidadeQuantidades(itens: any[], fonte: string, anteriores: any[] = []): string[] {
  const nums = new Set<number>();
  for (const m of String(fonte || '').match(/\d+(?:[.,]\d+)*/g) || []) {
    const cru = String(m).replace(/[.,]/g, '');
    if (cru) nums.add(Number(cru));
    const ponto = String(m).replace(/\./g, '').replace(',', '.');
    if (!Number.isNaN(Number(ponto))) nums.add(Number(ponto));
  }
  // Quantidade escrita em palavra ("dez anilhas") também vale como número do pedido
  const EM_PALAVRA: Record<string, number> = {
    um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9,
    dez: 10, onze: 11, doze: 12, quinze: 15, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, cem: 100
  };
  for (const p of normalizar(fonte).split(' ')) if (EM_PALAVRA[p]) nums.add(EM_PALAVRA[p]);
  const antes = new Map((anteriores || []).map((a: any) => [normalizar(a?.descricao || ''), Number(a?.quantidade) || 0]));
  const fmt = (v: number) => v.toLocaleString('pt-BR');
  const alertas: string[] = [];
  let soma = 0;
  let somaAnt = 0;
  for (const it of itens || []) {
    const q = Number(it?.quantidade) || 0;
    soma += q;
    const antigo = antes.get(normalizar(it?.descricao || ''));
    if (antigo) somaAnt += antigo;
    if (!(q > 1)) continue;
    if (antigo === q) continue; // já estava no rascunho, conferido quando entrou
    if (nums.has(q) || nums.has(q / 2)) continue; // número do pedido (ou metade, quando é em pares)
    alertas.push(`"${String(it?.descricao || '').slice(0, 60)}": li ${fmt(q)} unidade(s) e esse número não está no pedido. Qual é a quantidade certa?`);
  }
  if (somaAnt > 0 && soma > somaAnt * 5 && soma - somaAnt > 20) {
    alertas.push(`Conferência de quantidade: o rascunho tinha ${fmt(somaAnt)} unidade(s) e esta montagem ficou com ${fmt(soma)}. Não gravei com essa diferença — confirma as quantidades?`);
  }
  return alertas;
}

/** Nomes de produto que JÁ oferecemos ao dono/cliente (o que vem depois de "Usar", "Outra opção"). */
export function opcoesOferecidas(perguntas: string[] = []) {
  const nomes: { nome: string; chave: string }[] = [];
  for (const p of perguntas || []) {
    const texto = String(p || '');
    const trechos = [texto.split(/\bUsar\b/)[1] || '', ...texto.split(/Outra opção:|Outras opções:|Outras:/).slice(1)];
    for (const t of trechos) for (const m of t.matchAll(/"([^"]{3,})"/g)) nomes.push({ nome: m[1], chave: normalizar(m[1]) });
  }
  return nomes;
}

const semRepetir = (lista: string[]) => {
  const vistos = new Set<string>();
  return lista.filter((p) => {
    const k = normalizar(p).slice(0, 90);
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
};

export async function montarRascunho(base44: any, tenantId: string, pedido: any, anterior: any, fonteTexto = '', options: { somenteLeitura?: boolean; modoLead?: boolean } = {}) {
  const perguntas: string[] = [];
  const ressalvas: string[] = [];

  const rc = await resolverCliente(base44, tenantId, pedido.cliente || {}, Boolean(options.somenteLeitura));
  perguntas.push(...rc.perguntas);
  ressalvas.push(...rc.ressalvas);
  const cliente = rc.cliente;

  const catalogo = await carregarCatalogo(base44, tenantId);
  if (!pedido.itens?.length) perguntas.push('Quais itens e quantidades?');
  const comp = comporPedido(catalogo, pedido.itens || [], { modoLead: Boolean(options.modoLead) });
  perguntas.push(...comp.perguntas);

  // Regra 5: quantidade divergente do pedido não grava, pergunta
  perguntas.push(...sanidadeQuantidades(pedido.itens || [], fonteTexto, anterior?.pedido?.itens || []));

  // Regra 7: nunca dizer "não há no catálogo" de uma opção que nós mesmos já oferecemos
  const oferecidas = opcoesOferecidas(anterior?.perguntas || []);
  comp.naoCotados = comp.naoCotados.filter((linha) => {
    const descricao = (String(linha).match(/"([^"]+)"/) || ['', ''])[1];
    const alvo = normalizar(descricao);
    const nosItens = comp.itens.some((i) => {
      const nome = normalizar(i.item.nome);
      return nome === alvo || nome.includes(alvo) || alvo.includes(nome);
    });
    if (nosItens) return false; // já entrou no orçamento: não repete o aviso
    const oferecida = alvo ? oferecidas.find((o) => o.chave === alvo || o.chave.includes(alvo) || alvo.includes(o.chave)) : null;
    if (oferecida) {
      const pergunta = `Eu já te ofereci "${oferecida.nome}" para "${descricao}". Uso essa opção? Se preferir outra, me diz o nome.`;
      if (!perguntas.some((p) => normalizar(p).includes(normalizar(oferecida.nome)))) perguntas.push(pergunta);
      return false;
    }
    return true;
  });

  const avisosUnidade: string[] = [];
  const itens = comp.itens.map(({ item: it, quantidade, origem }) => {
    const linha = (pedido.itens || []).find((p: any) => p.descricao === origem);
    const up = normalizar(linha?.unidade_pedida || '');
    if (up && /^(m|m2|metro|metros|kg|quilo|quilos)$/.test(up) && !normalizar(it.und).startsWith(up[0])) {
      avisosUnidade.push(`"${origem}": pedido em ${linha.unidade_pedida}, mas o produto é vendido por ${it.und}. Considerei ${num(quantidade)} × ${it.und}.`);
    }
    return {
      product_id: it.product_id, cod: it.cod, nome: it.nome, quantidade,
      preco_unitario: it.preco, subtotal: r2(it.preco * quantidade), und: it.und, peso_kg: it.peso_kg
    };
  });
  const suposicoes = [...comp.suposicoes, ...avisosUnidade];

  const subtotal = r2(itens.reduce((s, i) => s + i.subtotal, 0));
  // Peso do frete: o cadastrado; sem ele, o que o nome do produto declara (decisão do dono, 28/10), sempre avisado
  const porNome: string[] = [];
  const pesoDe = (i: any) => {
    if (Number(i.peso_kg) > 0) return Number(i.peso_kg);
    const p = pesoPeloNome(i.nome);
    if (p && !porNome.includes(`${i.cod || i.nome} ${num(p)} kg`)) porNome.push(`${i.cod || i.nome} ${num(p)} kg`);
    return p || 0;
  };
  const pesoTotal = itens.reduce((s, i) => s + pesoDe(i) * i.quantidade, 0);
  const semPeso = itens.filter((i) => !pesoDe(i)).map((i) => i.cod || i.nome);
  if (porNome.length) ressalvas.push(`Peso pelo nome do produto (sem peso cadastrado): ${porNome.join(', ')}.`);
  if (semPeso.length) ressalvas.push(`Sem peso cadastrado nem no nome (fora do peso do frete): ${semPeso.join(', ')}.`);

  // Retirada confirmada pelo cliente: frete zero só com confirmação (nunca por CEP ausente ou frete zerado)
  const retiradaConfirmada = pedido.retirada_confirmada === true;

  // Destino do frete: CEP de entrega informado, senão o endereço do cliente (CNPJ)
  let destino: any = cliente ? { cidade: cliente.cidade, estado: cliente.estado } : null;
  if (!retiradaConfirmada) {
    if (cliente && !destino.estado && digitos(pedido.cliente?.cep).length === 8) {
      const cep = await consultarCep(pedido.cliente.cep);
      if (cep) destino = { cidade: cep.cidade, estado: cep.estado, cep: cep.cep };
    }
    if (digitos(pedido.cep_entrega).length === 8) {
      const cep = await consultarCep(pedido.cep_entrega);
      if (cep) destino = { cidade: cep.cidade, estado: cep.estado, cep: cep.cep };
      else perguntas.push(`Não achei o CEP de entrega ${pedido.cep_entrega}. Qual a cidade/UF da entrega?`);
    }
  }

  let frete: number | null = null;
  let freteOrigem = '';
  let freteObs = '';
  const informado = Number(pedido.frete_informado);
  if (retiradaConfirmada) {
    frete = 0;
    freteOrigem = 'retirada confirmada';
  } else if (informado > 0) {
    frete = r2(informado);
    freteOrigem = 'informado por você';
  } else if (destino?.estado && resolverUF(destino.estado)) {
    const tabela = await base44.asServiceRole.entities.TabelaFrete.filter({ ativo: true });
    const s = sugerirFrete({ estado: destino.estado, cidade: destino.cidade, pesoTotal, tabelaFrete: tabela });
    if (s && s.valor > 0) {
      frete = r2(s.valor);
      const piso = pesoTotal <= s.pesoLimite;
      freteOrigem = `tabela ${s.uf} ${piso ? `piso até ${num(s.pesoLimite)} kg` : (s.capital ? 'capital' : 'interior') + ' por kg'}, ${num(Math.round(pesoTotal * 10) / 10)} kg`;
      if (informado === 0) suposicoes.push('Frete veio zerado: apliquei o frete sugerido pela tabela do app. Se for frete grátis, me diz o valor 0 de novo com "frete grátis".');
      if (subtotal > 0 && frete >= subtotal * 0.5) {
        freteObs = `Frete ≥ 50% da mercadoria: ` + (piso
          ? `pedido de ${num(Math.round(pesoTotal * 10) / 10)} kg paga o piso fixo de ${s.uf} (${brl(s.valor)})` + (semPeso.length ? ', e há produto sem peso cadastrado' : '')
          : `peso alto (${num(Math.round(pesoTotal * 10) / 10)} kg × tabela de ${s.uf})`) + '.';
      }
    } else {
      perguntas.push(`Sem tabela de frete pra ${destino.estado}. Qual o valor do frete?`);
    }
  } else if (cliente) {
    perguntas.push('Sem CNPJ, cidade/UF ou CEP não calculo o frete. Me passa o CEP de entrega ou o valor do frete.');
  }

  const total = r2(subtotal + (frete || 0));
  // Conferência antes de responder: refaz cada linha e o total a partir das linhas finais
  const refeito = r2(itens.reduce((s, i) => s + r2(i.preco_unitario * i.quantidade), 0));
  if (refeito !== subtotal || r2(refeito + (frete || 0)) !== total) ressalvas.push(`Conferência: subtotal refeito ${brl(refeito)} x ${brl(subtotal)}. Confere antes de usar.`);
  const pronto = perguntas.length === 0 && !!cliente && itens.length > 0 && frete !== null;
  perguntas.splice(0, perguntas.length, ...semRepetir(perguntas));
  return {
    pedido, cliente, itens, subtotal, peso_total: pesoTotal, frete, frete_origem: freteOrigem, frete_obs: freteObs, total,
    composicoes: comp.composicoes, suposicoes, ressalvas, perguntas, pronto, nao_cotados: comp.naoCotados, semQuantidade: comp.semQuantidade, revisar: comp.revisar,
    padroes: comp.padroes || [], retirada_confirmada: retiradaConfirmada,
    gravado_id: anterior?.gravado_id || '', gravado_numero: anterior?.gravado_numero || ''
  };
}

function observacoesDoOrcamento(r: any) {
  return [
    'Criado pelo WhatsApp (modo gerente). Não enviado ao cliente.',
    r.composicoes.length ? 'Composição: ' + r.composicoes.join('; ') + '.' : '',
    r.suposicoes.length ? 'Suposições: ' + r.suposicoes.join(' ') : '',
    r.ressalvas.length ? 'Ressalvas: ' + r.ressalvas.join(' ') : '',
    r.nao_cotados?.length ? 'Não cotados (sem correspondência no catálogo): ' + r.nao_cotados.join(' ') : '',
    r.frete !== null ? `Frete: ${brl(r.frete)} (${r.frete_origem}).` : '',
    r.frete_obs
  ].filter(Boolean).join('\n');
}

function linhaCliente(c: any) {
  const origem = { criado: 'cadastrado agora pela consulta pública do CNPJ', completado: 'cadastro completado pela consulta pública', existente: 'já cadastrado', novo: 'novo, será cadastrado' }[c.situacao as string] || '';
  return `Cliente: ${c.nome || '?'}${c.fantasia ? ' / ' + c.fantasia : ''}${c.cpf_cnpj ? ' - ' + c.cpf_cnpj : ''}` +
    `${c.cidade || c.estado ? ', ' + [c.cidade, c.estado].filter(Boolean).join('/') : ''}${origem ? ' (' + origem + ')' : ''}`;
}

/** Resposta no modelo 5.6. */
function textoResposta(r: any, cabecalho: string) {
  const l: string[] = [cabecalho];
  // Só com o orçamento fechado: enquanto falta resposta, os números são das perguntas
  if (r.revisar?.length && !r.perguntas.length) {
    l.push('', '*Confira antes de enviar* (responde tipo "1. Sim 2. trocar por X"):', ...r.revisar.map((x: string, n: number) => `${n + 1}. ${x}`));
  }
  if (r.cliente) l.push('', linhaCliente(r.cliente));
  if (r.itens.length) {
    l.push('', 'Itens:');
    r.itens.forEach((i: any, n: number) => l.push(`${n + 1}. ${i.cod ? i.cod + ' ' : ''}${i.nome} - ${num(i.quantidade)} x ${brl(i.preco_unitario)} = ${brl(i.subtotal)}`));
    l.push('', `Subtotal: ${brl(r.subtotal)}`);
    if (r.frete !== null) l.push(`Frete (${r.frete_origem}): ${brl(r.frete)}${r.frete_obs ? '  ⚠️ ' + r.frete_obs : ''}`);
    l.push(`*Total: ${brl(r.total)}*`);
  }
  if (r.nao_cotados?.length) l.push('', 'Não cotados (sem correspondência no catálogo):', ...r.nao_cotados.map((x: string) => `- ${x}`));
  const obs = [...r.composicoes.map((c: string) => 'composição ' + c), ...r.suposicoes, ...r.ressalvas];
  if (obs.length) l.push('', (r.gravado_id ? 'Observações gravadas: ' : 'Observações: ') + obs.join(' | '));
  if (r.gravado_id) l.push('', `PDF: ${painelUrl()}/Orcamentos?abrir=${r.gravado_id} (abre o orçamento no painel, botão PDF)`);
  if (r.perguntas.length) {
    l.push('', 'Falta só (responde tipo "1. Sim 2. Sim"):', ...r.perguntas.map((p: string, n: number) => `${n + 1}. ${p}`));
  }
  return l.join('\n');
}

/** Grava (ou atualiza o já gravado) e confere o registro salvo, que é o que o PDF do painel imprime. */
// Item 023 fase 2: o vendedor automático do lead grava com observações para o CLIENTE (vão no PDF)
// e marca a origem; sem opções, segue igual ao modo gerente.
export async function gravar(base44: any, tenantId: string, r: any, opcoes: { observacoes?: string; origemCliente?: string } = {}) {
  const db = base44.asServiceRole.entities;
  let clienteId = r.cliente.id;
  if (!clienteId) {
    const c = await db.Cliente.create({
      fornecedor_id: tenantId,
      nome: r.cliente.nome,
      cpf_cnpj: r.cliente.cpf_cnpj || '',
      email: r.cliente.email || '',
      telefone: digitos(r.cliente.telefone) || '',
      endereco: r.cliente.endereco || '',
      cidade: r.cliente.cidade || '',
      estado: r.cliente.estado || '',
      cep: r.cliente.cep || '',
      ativo: true,
      observacoes: opcoes.origemCliente || 'Cadastrado pelo WhatsApp (modo gerente).'
    });
    clienteId = c.id;
    r.cliente.id = c.id;
  }
  const dados = {
    cliente_id: clienteId,
    cliente_nome: r.cliente.nome || '',
    tipo: 'orcamento',
    itens: r.itens.map((i: any) => ({ product_id: i.product_id, cod: i.cod, nome: i.nome, quantidade: i.quantidade, preco_unitario: i.preco_unitario, subtotal: i.subtotal })),
    subtotal: r.subtotal,
    frete: r.frete || 0,
    desconto: 0,
    total: r.total,
    status: 'pendente',
    observacoes: opcoes.observacoes ?? observacoesDoOrcamento(r)
  };
  let p: any;
  if (r.gravado_id) {
    const atual = (await db.Pedido.filter({ id: r.gravado_id, fornecedor_id: tenantId }, '-created_date', 1))?.[0];
    // Só ajusta orçamento ainda pendente; virou pedido ou foi mexido no painel → cria outro
    if (atual && atual.tipo === 'orcamento' && atual.status === 'pendente') {
      await db.Pedido.update(atual.id, dados);
      p = { ...atual, ...dados };
    }
  }
  if (!p) {
    // Mesmo formato do painel (Orcamentos.jsx): "ORC- Nome - telefone" (numeroOrcamento.js)
    p = await db.Pedido.create({
      fornecedor_id: tenantId,
      numero_pedido: await proximoNumeroOrcamento(db, tenantId, { id: clienteId, nome: r.cliente.nome, telefone: r.cliente.telefone }),
      data_pedido: new Date().toISOString().split('T')[0],
      ...dados
    });
  }

  // Regra 6: o gravado tem que ser idêntico à última montagem apresentada
  const conferir = async () => {
    const salvo = (await db.Pedido.filter({ id: p.id }, '-created_date', 1))?.[0];
    const divergencias: string[] = [];
    if (!salvo) divergencias.push('não consegui reler o orçamento salvo');
    else {
      if (String(salvo.cliente_id || '') !== String(clienteId || '')) divergencias.push('cliente diferente do registrado');
      if (String(salvo.cliente_nome || '') !== String(r.cliente.nome || '')) divergencias.push('nome do cliente diferente do registrado');
      if (!salvo.data_pedido) divergencias.push('orçamento salvo sem data de emissão');
      if ((salvo.itens || []).length !== r.itens.length) divergencias.push(`itens: ${(salvo.itens || []).length} salvos x ${r.itens.length} montados`);
      for (let i = 0; i < Math.min((salvo.itens || []).length, r.itens.length); i++) {
        const a = salvo.itens[i] || {}; const b = r.itens[i] || {};
        if (String(a.cod || '') !== String(b.cod || '') || String(a.nome || '') !== String(b.nome || '') ||
          Number(a.quantidade) !== Number(b.quantidade) || r2(a.preco_unitario) !== r2(b.preco_unitario) || r2(a.subtotal) !== r2(b.subtotal)) {
          divergencias.push(`item ${i + 1} diferente do montado`);
        }
      }
      const somaItens = r2((salvo.itens || []).reduce((s: number, i: any) => s + (Number(i.subtotal) || 0), 0));
      if (somaItens !== r.subtotal) divergencias.push(`subtotal: ${brl(somaItens)} salvo x ${brl(r.subtotal)}`);
      if (r2(salvo.frete) !== r2(r.frete || 0)) divergencias.push(`frete: ${brl(salvo.frete)} salvo x ${brl(r.frete || 0)}`);
      if (r2(salvo.total) !== r.total || r2(somaItens + r2(salvo.frete) - r2(salvo.desconto)) !== r.total) divergencias.push(`total: ${brl(salvo.total)} salvo x ${brl(r.total)}`);
    }
    return { salvo, divergencias };
  };
  let { salvo, divergencias } = await conferir();
  // Não bateu com o que foi mostrado: corrige na hora e confere de novo antes de responder
  if (divergencias.length) {
    await db.Pedido.update(p.id, dados);
    ({ salvo, divergencias } = await conferir());
    if (divergencias.length) divergencias.push('tentei regravar e continuou diferente');
  }
  return { pedido: salvo || p, divergencias };
}

/**
 * Trata a mensagem do dono se ela for sobre CRIAR/AJUSTAR orçamento.
 * Devolve { tratou: false } para cair no fluxo normal de consulta do gerente.
 */
export async function tratarOrcamentoGerente(base44: any, tenantId: string, conversa: any, texto: string, conversaTexto: string, opcoes: { regrasOrcamento?: string | null; confirmarGravacao?: boolean } = {}): Promise<{ tratou: boolean; resposta: string; gravou?: string; pdf?: string }> {
  const t = normalizar(texto).replace(/\./g, ' ').trim();
  const lido = lerRascunho(conversa);
  const atual = lido && !lido.vencido ? lido.r : null;

  // "manda o PDF": só para o dono, nesta conversa. Vale o orçamento citado ou o último gravado aqui.
  const querPdf = pedidoDePdf(texto);
  if (querPdf.pediu) {
    const alvo = querPdf.numero
      ? await acharOrcamentoCitado(base44.asServiceRole.entities, tenantId, querPdf.numero)
      : lido?.r?.gravado_id ? { id: lido.r.gravado_id, numero_pedido: lido.r.gravado_numero } : null;
    if (!alvo) return { tratou: true, resposta: querPdf.numero ? `Não achei o ${querPdf.numero} na sua conta.` : 'Qual orçamento? Me manda o número (ORC-...).' };
    const falta = lido?.r?.gravado_id === alvo.id ? (lido?.r?.revisar || []) : [];
    return {
      tratou: true, pdf: alvo.id,
      resposta: `PDF do ${alvo.numero_pedido}.` + (querPdf.paraCliente ? ' Eu mando só pra você; o envio ao cliente é seu.' : '') +
        (falta.length ? `\n⚠️ Ainda falta conferir:\n${falta.map((x: string, n: number) => `${n + 1}. ${x}`).join('\n')}` : '')
    };
  }

  // "1. Sim 2. Sim" / "tudo certo": confirma a conferência do orçamento já gravado, sem IA e sem regravar
  if (atual?.gravado_id && !atual.perguntas?.length && atual.revisar?.length) {
    const ok = confirmados(texto, atual.revisar);
    if (ok) {
      atual.conferidos = [...(atual.conferidos || []), ...ok];
      atual.revisar = atual.revisar.filter((x: string) => !ok.includes(x));
      await salvarRascunho(base44, conversa, atual);
      return atual.revisar.length
        ? { tratou: true, resposta: `Anotado. No ${atual.gravado_numero} ainda falta:\n${atual.revisar.map((x: string, n: number) => `${n + 1}. ${x}`).join('\n')}` }
        : { tratou: true, pdf: atual.gravado_id, resposta: `${atual.gravado_numero} conferido (pendente). Nada enviado ao cliente.` };
    }
  }

  if (CANCELA.test(t) && atual && !atual.gravado_id) {
    await salvarRascunho(base44, conversa, null);
    return { tratou: true, resposta: 'Rascunho descartado. Nada foi gravado.' };
  }
  // Grava (ou atualiza o já gravado) e confere o registro salvo: é o que o PDF do painel imprime.
  const gravarPronto = async (r: any) => {
    const ajuste = Boolean(r.gravado_id);
    const { pedido: p, divergencias } = await gravar(base44, tenantId, r);
    r.gravado_id = p.id;
    r.gravado_numero = p.numero_pedido;
    r.aguardando_confirmacao = false;
    if (conversa?.id && p.cliente_id && conversa.cliente_id !== p.cliente_id) {
      await base44.asServiceRole.entities.CRMConversa.update(conversa.id, { cliente_id: p.cliente_id });
    }
    // Item 022c: o lead do cliente vai para "Orçamento" no funil do CRM (só avança, nunca volta)
    if (!ajuste && p.cliente_id) {
      const cli = (await base44.asServiceRole.entities.Cliente.filter({ id: p.cliente_id }, '-created_date', 1))?.[0];
      if (cli) await moverLeadParaOrcamento(base44.asServiceRole.entities, tenantId, cli);
    }
    await salvarRascunho(base44, conversa, r);
    let cab = `Orçamento ${p.numero_pedido} ${ajuste ? 'atualizado' : 'gravado'} (pendente). Nada enviado ao cliente.`;
    if (divergencias.length) cab += `\n⚠️ Conferência do salvo falhou (${divergencias.join('; ')}). Confere no painel antes de usar.`;
    // PDF sozinho só quando não há nada a conferir e o salvo bateu com o mostrado
    return { tratou: true, gravou: p.id, resposta: textoResposta(r, cab), ...(r.revisar.length || divergencias.length ? {} : { pdf: p.id }) };
  };

  // "grava" virou desnecessário: responde o estado sem gravar de novo. Com confirmarGravacao
  // (fluxo do revendedor no CRM), é o "grava" que salva o orçamento pronto que aguarda confirmação.
  if (CONFIRMA.test(t) && t.length <= 40) {
    if (opcoes.confirmarGravacao && atual?.aguardando_confirmacao && atual.pronto) return await gravarPronto(atual);
    if (atual?.gravado_id) return { tratou: true, resposta: `O ${atual.gravado_numero} já está gravado (pendente). Nada foi enviado ao cliente. PDF: ${painelUrl()}/Orcamentos?abrir=${atual.gravado_id}` };
    if (atual) return { tratou: true, resposta: textoResposta(atual, '*Ainda não dá pra gravar.*') };
    return { tratou: true, resposta: 'Não tem orçamento em andamento. Me manda o pedido (cliente + itens) que eu monto e gravo.' };
  }
  if (!t || SO_CUMPRIMENTO.test(t)) return { tratou: false, resposta: '' };

  // O interpretador decide se é orçamento; não depende mais de a mensagem dizer "orçamento"
  // CNPJ/CPF diferente do rascunho = pedido de outro cliente: o rascunho antigo não entra
  const docMsg = (String(texto).match(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}|\d{3}\.?\d{3}\.?\d{3}-?\d{2}/) || [''])[0];
  const docRascunho = digitos(atual?.pedido?.cliente?.cpf_cnpj || atual?.cliente?.cpf_cnpj || '');
  const outroCliente = Boolean(docMsg && docRascunho && digitos(docMsg) !== docRascunho);
  const base = outroCliente ? null : atual;
  const rascunhoTexto = base ? JSON.stringify(base.pedido) : 'nenhum';
  const ai: any = await invocarIA(base44, {
    prompt: parserComRegras(opcoes.regrasOrcamento) +
      `\n\nRASCUNHO ATUAL (pedido): ${rascunhoTexto}` +
      (base?.perguntas?.length ? `\nPERGUNTAS QUE FIZEMOS AO DONO: ${base.perguntas.map((p: string, n: number) => `${n + 1}. ${p}`).join(' | ')}` : '') +
      (!base?.perguntas?.length && base?.revisar?.length ? `\nPERGUNTAS QUE FIZEMOS AO DONO (conferência; "Sim" mantém o item como está): ${base.revisar.map((p: string, n: number) => `${n + 1}. ${p}`).join(' | ')}` : '') +
      `\n\nCONVERSA RECENTE:\n${conversaTexto}` +
      `\n\nÚLTIMA MENSAGEM DO DONO: ${texto}`,
    response_json_schema: SCHEMA_PEDIDO
  });
  const pedido = typeof ai === 'string' ? JSON.parse(ai) : ai;
  if (pedido?.acao !== 'orcamento') return { tratou: false, resposta: '' };
  // Frete só vale como "informado por você" se o dono falou de frete nesta mensagem (ou antes, já
  // aceito no rascunho). Valor que a IA copiou do resumo anterior volta a ser calculado pela tabela.
  if (!/\bfretes?\b/i.test(texto)) {
    const anterior = Number(base?.pedido?.frete_informado);
    pedido.frete_informado = anterior >= 0 ? anterior : -1;
  }
  // Trava contra item vazado do histórico (caso de 28/10): só fica item que está na mensagem, no rascunho
  // ou nas 3 últimas mensagens do próprio dono (nunca nas respostas do gerente nem em pedido antigo)
  const doDono = String(conversaTexto || '').split('\n').filter((x) => x.startsWith('Dono: ')).slice(-3);
  const fonte = [texto, rascunhoTexto, ...doDono, ...(base?.itens || []).map((i: any) => i.nome), ...(base?.perguntas || [])].join(' ');
  const { ficam, fora } = itensComOrigem(pedido.itens || [], fonte);
  pedido.itens = ficam;

  // Regra 5: a sanidade compara as quantidades com o que o dono realmente disse
  // No modo gerente a conversa é a do CLIENTE: o telefone e o cadastro ligado a ela identificam o cliente.
  // No fluxo do revendedor (confirmarGravacao) a conversa é do próprio revendedor: não identificam o cliente.
  pedido.cliente = { ...(pedido.cliente || {}), telefone: opcoes.confirmarGravacao ? digitos(pedido.cliente?.telefone || '') : digitos(conversa?.telefone || pedido.cliente?.telefone || '') };
  pedido.cliente.cliente_id_contato = opcoes.confirmarGravacao ? '' : (conversa?.cliente_id || '');
  const r: any = await montarRascunho(base44, tenantId, pedido, base, [texto, ...doDono].join(' '));
  if (conversa?.id && r.cliente?.id && conversa.cliente_id !== r.cliente.id) {
    await base44.asServiceRole.entities.CRMConversa.update(conversa.id, { cliente_id: r.cliente.id });
  }
  // O que o dono já confirmou não volta (muda a quantidade ou o produto = texto novo = confere de novo)
  r.conferidos = base?.conferidos || [];
  r.revisar = [...new Set((r.revisar || []) as string[])].filter((x) => !r.conferidos.includes(x));
  if (fora.length) r.suposicoes.unshift(`Ignorei ${fora.map((d) => `"${d}"`).join(', ')}: não está na sua mensagem nem no rascunho.`);
  if (!r.pronto) {
    await salvarRascunho(base44, conversa, r);
    const cab = r.gravado_id ? `*${r.gravado_numero} continua como estava (ajuste incompleto).* Nada foi enviado ao cliente.` : '*Orçamento em montagem, nada gravado ainda.*';
    return { tratou: true, resposta: textoResposta(r, cab) };
  }

  // Fluxo do revendedor (confirmarGravacao): mostra a versão revisada e só grava com o "grava".
  if (opcoes.confirmarGravacao) {
    r.aguardando_confirmacao = true;
    await salvarRascunho(base44, conversa, r);
    const cab = r.gravado_id
      ? `*Versão revisada do ${r.gravado_numero} — ainda não gravada.* Responda "grava" para atualizar o orçamento. Nada foi enviado ao cliente.`
      : '*Confira o orçamento antes de gravar.* Responda "grava" para salvar. Nada foi enviado ao cliente.';
    return { tratou: true, resposta: textoResposta(r, cab) };
  }

  return await gravarPronto(r);
}