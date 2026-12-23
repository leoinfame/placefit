// ─── Imagem de produto pedida pelo cliente no WhatsApp (CRM 7206) ─────────────
// 22/12/2026. O cliente pede foto ou imagem de um produto:
//  - identifica item e variante pelo catálogo da empresa vinculada à conversa
//    (mesmo casamento do orçamento: resolverItem de catalogoRespondedor.ts);
//  - dúvida que muda o produto → UMA pergunta objetiva com as opções;
//  - "foto real" → só a foto verificada do catálogo (ProductTemplate.foto); sem ela,
//    diz que não há foto confirmada e OFERECE ilustração (nunca troca sozinho);
//  - "imagem/ilustração" → ilustração por IA (Core.GenerateImage) com a legenda
//    "Ilustração gerada por IA de X. Não é foto real." — DESLIGADA por padrão:
//    só com o segredo CRM_IMAGEM_IA=on (consome créditos de integração; aguarda aval);
//  - nada aqui grava ProductTemplate.foto, ficha ou vitrine: o arquivo fica separado;
//  - nunca por saudação, pergunta de preço ou simples recebimento de lista.
// Funções puras (sem banco, sem rede): o envio e o registro ficam no vendedorLead.

import { normalizar, palavrasDe, resolverItem, extrasDoItem, type ItemCatalogo } from './catalogoRespondedor.ts';
import { conteudoUtil, quandoMs } from './gatilhoLead.ts';

const PALAVRA_IMAGEM = /\b(foto|fotos|imagem|imagens|ilustracao|ilustracoes|ilustrativa|figura|figuras|desenho|desenhos)\b/;
const PEDIDO = /\b(manda|mandar|mande|envia|enviar|envie|tem|tens|teria|queria|quero|gostaria|mostra|mostrar|mostre|ver|ve|pode|passa|passar|consigo|consegue|preciso)\b/;
const PRECO = /\b(quanto custa|quanto custam|quanto e|quanto fica|quanto sai|qual o valor|qual o preco|valor|preco|precos|quanto ta|tabela de preco|orcamento|valor total|custo)\b/;
const COMECA_COM_IMAGEM = /^(foto|fotos|imagem|imagens|ilustracao|ilustracoes)\b/;

const CORTAR = new Set(('me manda mandar mande envia enviar envie pode poderia pra para por favor pf ai eu quero queria gostaria ' +
  'de do da dos das um uma uns umas o a os as no na tem tens teria voces voce vc vcs ver ve mostra mostrar mostre ' +
  'foto fotos imagem imagens ilustracao ilustracoes ilustrativa figura figuras desenho desenhos real reais verdadeira ' +
  'verdadeiro original gerada gerado gerar qual quais e eh que sobre desse dessa dele dela produto produtos alguma algum ' +
  'tambem preciso consigo consegue passa passar olha olhar podem seria sera meu minha faz fazer').split(' '));

/** Descrição do produto sem as palavras do pedido ("me manda uma foto da anilha de 10 kg?" → "anilha 10 kg"). */
export function descricaoDoPedido(texto: string): string {
  const toks = normalizar(texto).replace(/[?.!,]/g, ' ').split(' ').filter(Boolean);
  return toks.filter((w) => !CORTAR.has(w)).join(' ').trim();
}

export type PedidoImagem = { pediu: boolean; fotoReal: boolean; ilustracao: boolean; descricao: string };

/**
 * O cliente pediu foto ou imagem? Só com pedido explícito:
 * saudação, pergunta de preço e lista de itens não passam por aqui.
 * fotoReal = pediu "foto" (foto do produto); ilustracao = pediu "imagem/ilustração".
 */
export function pedidoDeImagem(texto: unknown): PedidoImagem {
  const bruto = String(texto ?? '').trim();
  const vazio: PedidoImagem = { pediu: false, fotoReal: false, ilustracao: false, descricao: '' };
  if (!bruto || !conteudoUtil(bruto)) return vazio;
  // Rajada de mensagens: o pedido é lido só na(s) linha(s) que pede(m) foto/imagem; as mensagens
  // anteriores (saudação, lista, pergunta) são contexto e não entram na descrição do produto.
  const linhas = bruto.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const comPedido = linhas.filter((l) => PALAVRA_IMAGEM.test(normalizar(l)));
  const foco = comPedido.length ? comPedido.join('\n') : bruto;
  const t = normalizar(foco);
  if (!PALAVRA_IMAGEM.test(t)) return vazio;
  if (PRECO.test(t)) return vazio;
  const pede = PEDIDO.test(t) || COMECA_COM_IMAGEM.test(t) || /\?\s*$/.test(foco);
  if (!pede) return vazio;
  const fotoReal = /\b(foto|fotos)\b/.test(t);
  const ilustracao = !fotoReal && /\b(imagem|imagens|ilustracao|ilustracoes|ilustrativa|figura|figuras|desenho|desenhos)\b/.test(t);
  return { pediu: true, fotoReal, ilustracao, descricao: descricaoDoPedido(foco) };
}

// ── Pergunta objetiva (só o que falta) e resposta do cliente ─────────────────

const MAX_OPCOES = 4;
const RE_ESCOLHA = /^"([^"]{2,140})" tem mais de uma opção\. Qual (foto|imagem) você quer ver\?/;
const RE_SUGESTAO = /^Não achei "([^"]{1,140})" no catálogo\. Qual (foto|imagem) você quer ver\?/;
const RE_QUAL_PRODUTO = /^De qual produto você quer a (foto|imagem)\?/;
const RE_OFERTA = /^Não tenho foto confirmada de "([^"]{2,140})"\. Quer que eu gere uma ilustração dele\?/;
const AFIRMATIVO = /^\s*(sim|pode|pode gerar|quero|quero sim|sim pode|gera|gerar|manda|manda sim|ok|okay|claro|beleza|isso|por favor|por gentileza|vai|pode ser)\b/i;

const linhasDeOpcoes = (opcoes: ItemCatalogo[]) =>
  opcoes.slice(0, MAX_OPCOES).map((o, i) => `${i + 1}. ${o.nome}${o.cod ? ` (${o.cod})` : ''}`);

export const perguntaQualProduto = (fotoReal = false) => `De qual produto você quer a ${fotoReal ? 'foto' : 'imagem'}?`;

export function perguntaEscolha(descricao: string, opcoes: ItemCatalogo[], fotoReal: boolean): string {
  const lista = opcoes.slice(0, MAX_OPCOES);
  const resto = opcoes.length - lista.length;
  return `"${descricao}" tem mais de uma opção. Qual ${fotoReal ? 'foto' : 'imagem'} você quer ver?\n` +
    linhasDeOpcoes(lista).join('\n') +
    (resto > 0 ? `\n... e mais ${resto}. Me diz o nome ou o código.` : '\n(ou me diz o nome ou o código)');
}

export function perguntaNaoAchou(descricao: string, sugestoes: ItemCatalogo[], fotoReal = false): string {
  // "Qual foto/imagem você quer ver?" guarda o que o cliente pediu (foto real x ilustração) para a resposta.
  const cab = `Não achei "${descricao}" no catálogo. Qual ${fotoReal ? 'foto' : 'imagem'} você quer ver?`;
  if (!sugestoes.length) return `${cab} Me diz o nome ou o código do produto.`;
  return `${cab} Você quis dizer:\n` +
    linhasDeOpcoes(sugestoes).join('\n') + '\n(ou me diz o nome do produto)';
}

export const ofertaIlustracao = (nome: string) =>
  `Não tenho foto confirmada de "${nome}". Quer que eu gere uma ilustração dele?`;

export type PendenteImagem = { tipo: 'escolha' | 'sugestao' | 'oferta'; descricao: string; fotoReal: boolean; opcoes: string[] };

/** Nossa última saída foi uma pergunta de imagem? (escolha de variante, sugestão ou oferta de ilustração) */
export function perguntaImagemPendente(msgs: any[]): PendenteImagem | null {
  const ordenadas = [...(msgs || [])].sort((a, b) => quandoMs(a) - quandoMs(b));
  let ultimaNossa: any = null;
  for (let i = ordenadas.length - 1; i >= 0; i--) {
    const m = ordenadas[i];
    if (m?.direcao === 'enviada' && m?.origem === 'sistema' && m?.status !== 'erro') { ultimaNossa = m; break; }
  }
  const c = String(ultimaNossa?.conteudo || '');
  const opcoes = [...c.matchAll(/^\d+\. (.+)$/gm)].map((m) => String(m[1]).replace(/\s*\([^)]*\)\s*$/, '').trim()).filter(Boolean);
  const e = c.match(RE_ESCOLHA);
  if (e) return { tipo: 'escolha', descricao: e[1], fotoReal: e[2] === 'foto', opcoes };
  const s = c.match(RE_SUGESTAO);
  if (s) return { tipo: 'sugestao', descricao: s[1], fotoReal: s[2] === 'foto', opcoes };
  const q = c.match(RE_QUAL_PRODUTO);
  if (q) return { tipo: 'sugestao', descricao: '', fotoReal: q[1] === 'foto', opcoes: [] };
  const o = c.match(RE_OFERTA);
  if (o) return { tipo: 'oferta', descricao: o[1], fotoReal: false, opcoes: [] };
  return null;
}

/** A mensagem nova responde à nossa pergunta de imagem? (número da opção, nome, detalhe ou "sim" na oferta) */
export function respostaImagemPendente(pend: PendenteImagem | null, textoNovo: string): PedidoImagem | null {
  if (!pend) return null;
  const texto = String(textoNovo || '').trim();
  if (!texto) return null;
  if (pend.tipo === 'oferta') {
    if (!AFIRMATIVO.test(texto)) return null;
    return { pediu: true, fotoReal: false, ilustracao: true, descricao: pend.descricao };
  }
  const n = Number(texto.replace(/[^\d]/g, ''));
  if (/^\s*\d{1,2}\s*[.)]?\s*$/.test(texto) && n >= 1 && n <= pend.opcoes.length) {
    return { pediu: true, fotoReal: pend.fotoReal, ilustracao: !pend.fotoReal, descricao: pend.opcoes[n - 1] };
  }
  const resposta = descricaoDoPedido(texto);
  if (!resposta) return null;
  // Pedido novo de imagem ("me manda a foto do kettlebell") não é resposta à pergunta: segue como pedido.
  if (pedidoDeImagem(texto).pediu) return null;
  const descricao = pend.tipo === 'escolha' ? `${pend.descricao} ${resposta}` : resposta;
  return { pediu: true, fotoReal: pend.fotoReal, ilustracao: !pend.fotoReal, descricao };
}

// ── Item e variante pelo catálogo da empresa ─────────────────────────────────

export type ResolucaoImagem =
  | { status: 'ok'; item: ItemCatalogo }
  | { status: 'perguntar'; pergunta: string; opcoes: ItemCatalogo[] };

const casaPalavra = (p: string, palavrasItem: string[]) =>
  palavrasItem.some((w) => w.startsWith(p) || (w.length >= 4 && p.startsWith(w)));

function candidatosExatos(catalogo: ItemCatalogo[], descricao: string): ItemCatalogo[] {
  const palavras = palavrasDe(descricao);
  const numeros = normalizar(descricao).split(' ').filter((w) => /^\d+(\.\d+)?$/.test(w)).map(Number);
  if (!palavras.length) return [];
  return (catalogo || []).filter((item) => {
    const doItem = String(item.chave || '').split(' ');
    const nums = new Set(doItem.filter((w) => /^\d+(\.\d+)?$/.test(w)).map(Number));
    if (item.peso_kg) nums.add(Number(item.peso_kg));
    return palavras.every((p) => casaPalavra(p, doItem)) && numeros.every((n) => nums.has(n));
  });
}

/**
 * Resolve o pedido de imagem em UM item do catálogo. Variante ambígua (ou escolhida pela
 * regra do óbvio) nunca vira foto sozinha: devolve pergunta com as opções.
 */
export function resolverImagem(catalogo: ItemCatalogo[], descricao: string, fotoReal = false): ResolucaoImagem {
  const desc = String(descricao || '').trim();
  if (!desc || !palavrasDe(desc).length) return { status: 'perguntar', pergunta: perguntaQualProduto(fotoReal), opcoes: [] };
  const r = resolverItem(catalogo || [], desc);
  if (r.status === 'ok' && !r.suposicao) return { status: 'ok', item: r.item };
  if (r.status === 'ok') {
    const opcoes = candidatosExatos(catalogo, desc).sort((a, b) => extrasDoItem(a, desc) - extrasDoItem(b, desc));
    const lista = opcoes.length ? opcoes : [r.item];
    return { status: 'perguntar', pergunta: perguntaEscolha(desc, lista, fotoReal), opcoes: lista };
  }
  if (r.status === 'ambiguo') {
    const opcoes = [...r.opcoes].sort((a, b) => extrasDoItem(a, desc) - extrasDoItem(b, desc) || a.preco - b.preco);
    return { status: 'perguntar', pergunta: perguntaEscolha(desc, opcoes, fotoReal), opcoes };
  }
  if (r.sugestoes.length) return { status: 'perguntar', pergunta: perguntaNaoAchou(desc, r.sugestoes, fotoReal), opcoes: r.sugestoes };
  return { status: 'perguntar', pergunta: perguntaNaoAchou(desc, [], fotoReal), opcoes: [] };
}

// ── Interruptores, legendas e prompt ─────────────────────────────────────────

const env = (nome: string) => String((globalThis as any).Deno?.env?.get?.(nome) || '').trim().toLowerCase();

/** Fluxo de imagem no atendimento: ligado; desliga com CRM_IMAGEM_PRODUTO=off. */
export const imagemProdutoHabilitada = () => env('CRM_IMAGEM_PRODUTO') !== 'off';

/** Gerador de ilustração por IA: DESLIGADO; só com CRM_IMAGEM_IA=on (consome créditos). */
export const geradorIaHabilitado = () => env('CRM_IMAGEM_IA') === 'on';

export const PREFIXO_IA = '[Imagem IA: ';
export const PREFIXO_FOTO = '[Foto do catálogo: ';

export const legendaIlustracao = (nome: string) => `Ilustração gerada por IA de ${nome}. Não é foto real.`;
export const legendaFoto = (nome: string) => `${nome} — foto do catálogo`;

export const MSG_IMAGEM_INDISPONIVEL = 'Não consigo gerar ilustração agora por aqui. Já avisei o time e uma pessoa te responde por aqui.';
export const MSG_IMAGEM_FALHOU = 'Não consegui te mandar a imagem agora. Já avisei o time e uma pessoa te responde por aqui.';

/** Atributos confirmados do produto (só o que está no catálogo). */
export function detalhesDoProduto(t: any): string {
  return [
    t?.categoria, t?.subcategoria, t?.tipo_anilha, t?.tipo_furo, t?.acabamento, t?.pegada,
    t?.barra_acabamento, t?.bojo_formato, t?.dumbell_tipo, t?.piso_formato,
    t?.piso_espessura_mm ? `${t.piso_espessura_mm} mm` : '',
    Number(t?.peso_kg) > 0 ? `${String(t.peso_kg).replace('.', ',')} kg` : ''
  ].filter(Boolean).join(' · ');
}

export function promptIlustracao(nome: string, detalhes: string): string {
  return `Fotografia de catálogo de produto de academia: "${nome}".` +
    (detalhes ? ` Características confirmadas do produto: ${detalhes}.` : '') +
    ' Um único produto, inteiro, centralizado, fundo de estúdio claro e neutro, iluminação suave, alta nitidez, fotorrealista.' +
    ' Sem pessoas, sem texto, sem números, sem marca, sem logotipo, sem preço.';
}

export const conteudoImagem = (prefixo: string, url: string, legenda: string) => `${prefixo}${url}]\n${legenda}`;

export function urlDoConteudo(conteudo: string, prefixo: string): string {
  const c = String(conteudo || '');
  if (!c.startsWith(prefixo)) return '';
  const fim = c.indexOf(']', prefixo.length);
  return fim > 0 ? c.slice(prefixo.length, fim).trim() : '';
}

/** Imagem de sistema já tentada nesta conversa com a mesma legenda (para reaproveitar / não reenviar). */
export function imagemAnterior(msgs: any[], prefixo: string, legenda: string): { url: string; status: string; em: number } | null {
  for (const m of msgs || []) {
    if (m?.direcao !== 'enviada' || m?.origem !== 'sistema' || m?.tipo !== 'imagem') continue;
    const c = String(m.conteudo || '');
    if (!c.startsWith(prefixo) || !c.includes('\n' + legenda)) continue;
    const url = urlDoConteudo(c, prefixo);
    if (url) return { url, status: String(m.status || ''), em: quandoMs(m) };
  }
  return null;
}