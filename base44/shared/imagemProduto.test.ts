// Rodar a partir da raiz do app:  deno test -A --no-check base44/shared/imagemProduto.test.ts
// 22/12/2026 — imagem de produto pedida pelo cliente no WhatsApp (7206).
// Dados fictícios, banco em memória, envio/geração simulados: nada toca o banco real, o WAHA ou créditos.
import { pedidoDeImagem, resolverImagem, perguntaImagemPendente, respostaImagemPendente, legendaIlustracao, legendaFoto, conteudoImagem, imagemAnterior, PREFIXO_IA, PREFIXO_FOTO, MSG_IMAGEM_INDISPONIVEL } from './imagemProduto.ts';
import { atenderLead } from './vendedorLead.ts';

function ok(c: boolean, m: string) { if (!c) throw new Error('falhou: ' + m); }

// ── funções puras ────────────────────────────────────────────────────────────
Deno.test('pedidoDeImagem: só pedido explícito de foto/imagem; saudação, preço e lista não passam', () => {
  const f = pedidoDeImagem('me manda uma foto da anilha de 10 kg');
  ok(f.pediu && f.fotoReal && !f.ilustracao && f.descricao === 'anilha 10 kg', 'foto: ' + JSON.stringify(f));
  const i = pedidoDeImagem('quero ver uma imagem do kettlebell 16kg');
  ok(i.pediu && !i.fotoReal && i.ilustracao && i.descricao === 'kettlebell 16 kg', 'imagem: ' + JSON.stringify(i));
  const r = pedidoDeImagem('tem foto real do halter sextavado 8kg?');
  ok(r.pediu && r.fotoReal && r.descricao === 'halter sextavado 8 kg', 'foto real: ' + JSON.stringify(r));
  ok(!pedidoDeImagem('oi, tudo bem?').pediu, 'saudação não gera imagem');
  ok(!pedidoDeImagem('quanto custa a anilha 10 kg? me manda uma foto').pediu, 'pergunta de preço não gera imagem');
  ok(!pedidoDeImagem('10 anilhas 25kg, 5 halteres 10kg, 2 kettlebells 16kg').pediu, 'lista não gera imagem');
  ok(!pedidoDeImagem('[Mídia]').pediu, 'mídia não é pedido');
  ok(pedidoDeImagem('foto da anilha 10kg').pediu, 'pedido curto no início conta');
});

Deno.test('resolverImagem: item claro resolve; variante ambígua pergunta só o que falta; fora do catálogo pergunta', () => {
  const cat = [
    { product_id: 't1', nome: 'Anilha Vazada Injetado Olímpica 10kg', cod: 'ANI-1', categoria: 'Anilhas', subcategoria: '', und: 'peça', peso_kg: 10, detalhes: '', preco: 50, busca: 'anilha vazada injetado olimpica 10 kg anilhas', chave: 'anilha vazada injetado olimpica 10 kg anilhas' },
    { product_id: 't2', nome: 'Anilha Sport Injetado 10kg', cod: 'ANI-2', categoria: 'Anilhas', subcategoria: '', und: 'peça', peso_kg: 10, detalhes: '', preco: 45, busca: 'anilha sport injetado 10 kg anilhas', chave: 'anilha sport injetado 10 kg anilhas' }
  ];
  const claro = resolverImagem(cat, 'anilha vazada injetado olimpica 10 kg', true);
  ok(claro.status === 'ok' && claro.item.product_id === 't1', 'claro resolve');
  const amb = resolverImagem(cat, 'anilha 10 kg', true);
  ok(amb.status === 'perguntar' && amb.pergunta.startsWith('"anilha 10 kg" tem mais de uma opção. Qual foto você quer ver?'), 'ambíguo pergunta: ' + amb.pergunta);
  ok(amb.opcoes.length === 2 && amb.pergunta.includes('1. Anilha') && amb.pergunta.includes('2. Anilha'), 'opções numeradas');
  const nada = resolverImagem(cat, 'esteira ergométrica', false);
  ok(nada.status === 'perguntar' && /Não achei "esteira ergométrica" no catálogo/.test(nada.pergunta), 'não achou');
  ok(resolverImagem(cat, 'esteira ergométrica', true).pergunta.startsWith('Não achei "esteira ergométrica" no catálogo. Qual foto você quer ver?'), 'não achou mantém o pedido de foto real');
  ok(resolverImagem(cat, '', false).pergunta === 'De qual produto você quer a imagem?', 'sem produto');
  ok(resolverImagem(cat, '', true).pergunta === 'De qual produto você quer a foto?', 'sem produto (foto real)');
});

Deno.test('pergunta pendente: resposta por número ou por nome completa a escolha; oferta só com "sim"', () => {
  const q = perguntaImagemPendente([{ id: 'q1', direcao: 'enviada', origem: 'sistema', status: 'enviada', created_date: '2026-12-22T10:00:00Z', conteudo: '"anilha 10 kg" tem mais de uma opção. Qual foto você quer ver?\n1. Anilha Vazada 10kg (ANI-1)\n2. Anilha Sport 10kg (ANI-2)\n(ou me diz o nome ou o código)' }]);
  ok(!!q && q.tipo === 'escolha' && q.fotoReal && q.opcoes.length === 2, 'detectou escolha');
  const porNumero = respostaImagemPendente(q, '2');
  ok(!!porNumero && porNumero.descricao === 'Anilha Sport 10kg' && porNumero.fotoReal, 'número escolhe a opção');
  const porTexto = respostaImagemPendente(q, 'a vazada');
  ok(!!porTexto && porTexto.descricao === 'anilha 10 kg vazada' && porTexto.fotoReal, 'texto completa a descrição');
  const oferta = perguntaImagemPendente([{ id: 'q2', direcao: 'enviada', origem: 'sistema', status: 'enviada', created_date: '2026-12-22T10:00:00Z', conteudo: 'Não tenho foto confirmada de "Anilha Sport 10kg". Quer que eu gere uma ilustração dele?' }]);
  ok(!!oferta && oferta.tipo === 'oferta', 'detectou oferta');
  ok(respostaImagemPendente(oferta, 'pode gerar')?.ilustracao === true, '"pode gerar" aceita a ilustração');
  ok(respostaImagemPendente(oferta, 'não, obrigado') === null, '"não" não gera nada');
});

Deno.test('pendente "não achei" e "qual produto" guardam foto real x ilustração e aceitam a resposta', () => {
  const naoAchou = perguntaImagemPendente([{ id: 'q3', direcao: 'enviada', origem: 'sistema', status: 'enviada', created_date: '2026-12-22T10:00:00Z', conteudo: 'Não achei "esteira ergométrica" no catálogo. Qual foto você quer ver? Me diz o nome ou o código do produto.' }]);
  ok(!!naoAchou && naoAchou.tipo === 'sugestao' && naoAchou.fotoReal, 'não achei guarda o pedido de foto real');
  const r3 = respostaImagemPendente(naoAchou, 'anilha vazada 10 kg');
  ok(!!r3 && r3.fotoReal && !r3.ilustracao && r3.descricao === 'anilha vazada 10 kg', 'resposta ao não achei mantém foto real: ' + JSON.stringify(r3));
  const sugestao = perguntaImagemPendente([{ id: 'q5', direcao: 'enviada', origem: 'sistema', status: 'enviada', created_date: '2026-12-22T10:00:00Z', conteudo: 'Não achei "esteira ergométrica" no catálogo. Qual imagem você quer ver? Você quis dizer:\n1. Anilha Sport Injetado 10kg (ANI-2)\n(ou me diz o nome do produto)' }]);
  ok(!!sugestao && sugestao.tipo === 'sugestao' && !sugestao.fotoReal && sugestao.opcoes.length === 1, 'sugestão guarda ilustração');
  const qual = perguntaImagemPendente([{ id: 'q4', direcao: 'enviada', origem: 'sistema', status: 'enviada', created_date: '2026-12-22T10:00:00Z', conteudo: 'De qual produto você quer a foto?' }]);
  ok(!!qual && qual.tipo === 'sugestao' && qual.fotoReal && qual.opcoes.length === 0, 'qual produto guarda foto real');
  const r4 = respostaImagemPendente(qual, 'anilha vazada 10 kg');
  ok(!!r4 && r4.fotoReal && r4.descricao === 'anilha vazada 10 kg', 'resposta ao qual produto: ' + JSON.stringify(r4));
});

Deno.test('legendas, conteúdo registrado e reaproveitamento da imagem', () => {
  ok(legendaIlustracao('Anilha 10kg') === 'Ilustração gerada por IA de Anilha 10kg. Não é foto real.', 'legenda IA');
  ok(legendaFoto('Anilha 10kg') === 'Anilha 10kg — foto do catálogo', 'legenda foto');
  const c = conteudoImagem(PREFIXO_IA, 'https://img/x.png', legendaIlustracao('Anilha 10kg'));
  const m = imagemAnterior([{ direcao: 'enviada', origem: 'sistema', tipo: 'imagem', status: 'erro', conteudo: c }], PREFIXO_IA, legendaIlustracao('Anilha 10kg'));
  ok(!!m && m.url === 'https://img/x.png' && m.status === 'erro', 'reaproveita a imagem da falha');
  ok(imagemAnterior([{ direcao: 'enviada', origem: 'sistema', tipo: 'imagem', status: 'erro', conteudo: c }], PREFIXO_IA, legendaIlustracao('Outra coisa')) === null, 'não reaproveita legenda diferente');
});

// ── fluxo no vendedor automático (banco em memória, envio simulado) ───────────
function banco(seed: Record<string, any[]>) {
  const t: Record<string, any[]> = {};
  let n = 0;
  const casa = (r: any, q: any) => Object.entries(q).every(([k, v]) =>
    v && typeof v === 'object' && '$in' in (v as any) ? (v as any).$in.includes(r[k]) : (r[k] ?? '') === v);
  const db: any = {};
  const nomes = ['CRMMensagem', 'CRMConversa', 'CRMAlerta', 'Cliente', 'Pedido', 'ProductTemplate', 'SupplierProduct', 'LojaConfig', 'User', 'CRMBotPausa'];
  for (const e of nomes) {
    t[e] = (seed[e] || []).map((r) => ({ ...r }));
    db[e] = {
      async filter(q: any, sort?: string, lim = 1000) {
        let rows = t[e].filter((r) => casa(r, q));
        if (sort) { const d = sort.startsWith('-'); const f = sort.replace('-', ''); rows = [...rows].sort((a, b) => (String(a[f]) < String(b[f]) ? -1 : 1) * (d ? -1 : 1)); }
        return rows.slice(0, lim).map((r) => ({ ...r }));
      },
      async create(dd: any) { const r = { id: e + ++n, created_date: new Date(Date.now() + n).toISOString().replace('Z', ''), ...dd }; t[e].push(r); return { ...r }; },
      async update(id: string, p: any) { Object.assign(t[e].find((r) => r.id === id) || {}, p); },
      async get(id: string) { const r = t[e].find((x) => x.id === id); if (!r) throw new Error('não encontrado'); return { ...r }; }
    };
  }
  const entidades = new Proxy({}, { get: (_x, e: string) => db[e] });
  const base44: any = { asServiceRole: { entities: entidades, integrations: { Core: { GenerateImage: async () => ({ url: 'https://img/mock.png' }), InvokeLLM: async () => null } } } };
  return { db, t, base44 };
}

const TENANT = 'u1';
const catalogo = () => ({
  ProductTemplate: [
    { id: 't1', nome: 'Anilha Vazada Injetado Olímpica 10kg', cod: 'ANI-1', categoria: 'Anilhas', subcategoria: '', peso_kg: 10, und: 'peça', acabamento: 'Injetada', ativo: true, foto: 'https://img/anilha10.jpg' },
    { id: 't2', nome: 'Anilha Sport Injetado 10kg', cod: 'ANI-2', categoria: 'Anilhas', subcategoria: '', peso_kg: 10, und: 'peça', acabamento: 'Pintada', ativo: true, foto: '' },
    { id: 't3', nome: 'Kettlebell Emborrachado 16kg', cod: 'KB-16', categoria: 'Kettlebells', subcategoria: '', peso_kg: 16, und: 'peça', acabamento: 'Emborrachado', ativo: true, foto: 'https://img/kb16.jpg' },
    { id: 't9', nome: 'Anilha Sextavada 10kg', cod: 'OUTRA-1', categoria: 'Anilhas', subcategoria: '', peso_kg: 10, und: 'peça', ativo: true, foto: 'https://img/outra.jpg' }
  ],
  SupplierProduct: [
    { id: 'sp1', supplier_id: TENANT, product_id: 't1', preco: 50, margem: 20, disponivel: true },
    { id: 'sp2', supplier_id: TENANT, product_id: 't2', preco: 45, margem: 20, disponivel: true },
    { id: 'sp3', supplier_id: TENANT, product_id: 't3', preco: 200, margem: 20, disponivel: true },
    { id: 'sp9', supplier_id: 'u2', product_id: 't9', preco: 40, margem: 20, disponivel: true }
  ]
});

function montarMsgs(sequencia: { de: 'cliente' | 'nos'; texto: string; origem?: string; status?: string }[]) {
  const base = Date.now() - 120000;
  const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '');
  const msgs: any[] = [
    { id: 'm0', conversa_id: 'c1', direcao: 'recebida', origem: 'waha', conteudo: 'quero a tabela de atacado', meta_message_id: 'w0', created_date: iso(base) },
    { id: 'bv', conversa_id: 'c1', direcao: 'enviada', origem: 'sistema', conteudo: '[PDF: Tabela.pdf]\nOlá!', status: 'enviada', created_date: iso(base + 2000) }
  ];
  let i = 0;
  for (const s of sequencia) {
    i++;
    const t = base + 5000 + i * 2000;
    msgs.push(s.de === 'cliente'
      ? { id: 'r' + i, conversa_id: 'c1', direcao: 'recebida', origem: 'waha', conteudo: s.texto, meta_message_id: 'w' + i, created_date: iso(t) }
      : { id: 's' + i, conversa_id: 'c1', direcao: 'enviada', origem: s.origem || 'sistema', conteudo: s.texto, status: s.status || 'enviada', created_date: iso(t) });
  }
  return msgs;
}

function cenario(msgs: any[], extra: any = {}) {
  const { db, t, base44 } = banco({ CRMMensagem: msgs, CRMConversa: [{ id: 'c1', etapa: 'novo' }], ...catalogo() });
  const out: any = { imagens: [], textos: [], alertas: [], gerou: 0 };
  const ctx: any = {
    db, base44, owner: { id: TENANT, empresa: 'MuscularFit', logomarca: '' },
    conversa: { id: 'c1', etapa: 'novo', telefone: '5531972070371', nome_contato: 'Carlos' },
    messageId: [...msgs].reverse().find((m) => m.direcao === 'recebida')?.meta_message_id || '',
    enviarTexto: async (x: string) => { out.textos.push(x); return { ok: true, id: 'out' + out.textos.length, error: '' }; },
    enviarPdf: async () => ({ ok: true, id: 'pdf', error: '' }),
    enviarImagem: async (b: Uint8Array, nome: string, legenda: string) => { out.imagens.push({ nome, legenda, bytes: b.length }); return { ok: true, id: 'img' + out.imagens.length, error: '' }; },
    pdfCfg: { url: 'x', user: 'u', pass: 'p' },
    avisarDono: async (a: any[]) => { out.alertas.push(...a); },
    esperar: async () => {},
    deps: {
      ler: async () => ({ acao: 'consulta', cliente: {}, itens: [], pergunta: '', endereco: '' }),
      baixarImagem: async () => new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]),
      gerarImagem: async (a: any) => { out.gerou++; out.prompt = a.prompt; return { url: 'https://img/ilustracao.png' }; },
      ...(extra.deps || {})
    },
    ...(extra.ctx || {})
  };
  return { ctx, out, t };
}

Deno.test('foto real: item claro com foto verificada → uma mídia com legenda, registrada, e nada mais', async () => {
  const c = cenario(montarMsgs([{ de: 'cliente', texto: 'me manda a foto da anilha vazada injetado olimpica 10 kg' }]));
  const r = await atenderLead(c.ctx);
  ok(r.motivo === 'imagem_enviada' && r.atuou, 'enviou: ' + r.motivo);
  ok(c.out.imagens.length === 1 && c.out.imagens[0].legenda === 'Anilha Vazada Injetado Olímpica 10kg — foto do catálogo', 'legenda da foto: ' + JSON.stringify(c.out.imagens));
  ok(c.out.textos.length === 0, 'sem aviso extra de que vai gerar');
  ok(c.out.gerou === 0, 'não chamou o gerador de IA');
  const reg = c.t.CRMMensagem.find((m: any) => m.tipo === 'imagem' && m.direcao === 'enviada');
  ok(!!reg && reg.status === 'enviada' && String(reg.conteudo).startsWith(PREFIXO_FOTO), 'linha registrada');
  // reentrega do mesmo evento: não envia de novo
  const r2 = await atenderLead(c.ctx);
  ok(!r2.atuou && c.out.imagens.length === 1, 'evento repetido não duplica: ' + r2.motivo);
});

Deno.test('variante ambígua: pergunta numerada sem imagem; resposta do cliente escolhe e então envia', async () => {
  const q = '"anilha 10 kg" tem mais de uma opção. Qual foto você quer ver?\n1. Anilha Sport Injetado 10kg (ANI-2)\n2. Anilha Vazada Injetado Olímpica 10kg (ANI-1)\n(ou me diz o nome ou o código)';
  const c = cenario(montarMsgs([{ de: 'cliente', texto: 'me manda foto da anilha de 10 kg' }]));
  const r = await atenderLead(c.ctx);
  ok(r.motivo === 'imagem_perguntou' && c.out.imagens.length === 0, 'perguntou sem imagem');
  ok(c.out.textos.length === 1 && c.out.textos[0].startsWith('"anilha 10 kg" tem mais de uma opção. Qual foto você quer ver?'), 'pergunta numerada: ' + c.out.textos[0]);
  // cliente responde "2" (a vazada, que tem foto) na mensagem seguinte
  const msgs2 = montarMsgs([{ de: 'cliente', texto: 'me manda foto da anilha de 10 kg' }, { de: 'nos', texto: c.out.textos[0] }, { de: 'cliente', texto: '2' }]);
  const c2 = cenario(msgs2);
  const r2 = await atenderLead(c2.ctx);
  ok(r2.motivo === 'imagem_enviada' && c2.out.imagens.length === 1, 'escolha por número enviou a foto: ' + r2.motivo);
  ok(c2.out.imagens[0].legenda.includes('Anilha Vazada Injetado Olímpica 10kg'), 'foto da variante escolhida');
});

Deno.test('foto real sem foto confirmada: diz que não há e OFERECE ilustração (não troca sozinho)', async () => {
  const c = cenario(montarMsgs([{ de: 'cliente', texto: 'tem foto real da anilha sport injetado 10kg?' }]));
  const r = await atenderLead(c.ctx);
  ok(r.motivo === 'imagem_sem_foto' && c.out.imagens.length === 0 && c.out.gerou === 0, 'não gerou nem trocou');
  ok(c.out.textos[0] === 'Não tenho foto confirmada de "Anilha Sport Injetado 10kg". Quer que eu gere uma ilustração dele?', 'oferta: ' + c.out.textos[0]);
  // cliente aceita: gerador desligado por padrão → informa a limitação e avisa o dono no painel (sem crédito)
  const c2 = cenario(montarMsgs([{ de: 'cliente', texto: 'tem foto real da anilha sport injetado 10kg?' }, { de: 'nos', texto: c.out.textos[0] }, { de: 'cliente', texto: 'pode gerar' }]));
  const r2 = await atenderLead(c2.ctx);
  ok(r2.motivo === 'imagem_limite' && c2.out.imagens.length === 0 && c2.out.gerou === 0, 'gerador desligado não gera: ' + r2.motivo);
  ok(c2.out.textos[0] === MSG_IMAGEM_INDISPONIVEL, 'informa a limitação');
  ok(c2.t.CRMAlerta.some((a: any) => String(a.chave || '').startsWith('imagem:')), 'dono avisado no painel');
});

Deno.test('ilustração com o gerador ligado (simulado): envia com a legenda de IA, uma vez', async () => {
  const c = cenario(montarMsgs([{ de: 'cliente', texto: 'me manda uma imagem do kettlebell emborrachado 16kg' }]), { ctx: { geradorIa: true } });
  const r = await atenderLead(c.ctx);
  ok(r.motivo === 'imagem_enviada' && c.out.gerou === 1 && c.out.imagens.length === 1, 'gerou e enviou: ' + r.motivo);
  ok(c.out.imagens[0].legenda === 'Ilustração gerada por IA de Kettlebell Emborrachado 16kg. Não é foto real.', 'legenda IA: ' + c.out.imagens[0].legenda);
  ok(String(c.out.prompt).includes('Kettlebell Emborrachado 16kg') && /sem texto/i.test(String(c.out.prompt)), 'prompt com atributo confirmado');
  const reg = c.t.CRMMensagem.find((m: any) => m.tipo === 'imagem' && m.direcao === 'enviada');
  ok(!!reg && String(reg.conteudo).includes('https://img/ilustracao.png'), 'guarda a URL para reaproveitar');
  // nada foi gravado no catálogo (arquivo separado da foto, ficha e vitrine)
  ok(c.t.ProductTemplate.find((x: any) => x.id === 't3').foto === 'https://img/kb16.jpg', 'foto do catálogo intacta');
});

Deno.test('falha no envio: definitiva reaproveita a imagem criada; incerta não reenvia às cegas', async () => {
  // falha definitiva: HTTP de erro do WAHA → linha "erro"; próxima tentativa reusa a URL (não gera de novo)
  const c = cenario(montarMsgs([{ de: 'cliente', texto: 'me manda uma imagem do kettlebell emborrachado 16kg' }]), {
    ctx: { geradorIa: true, enviarImagem: async () => ({ ok: false, id: '', error: 'HTTP 500', incerto: false }) }
  });
  const r = await atenderLead(c.ctx);
  ok(r.motivo === 'imagem_falhou' && c.out.gerou === 1, 'gerou uma vez e falhou no envio');
  ok(c.t.CRMMensagem.find((m: any) => m.tipo === 'imagem').status === 'erro', 'linha com erro');
  // segunda tentativa (nova mensagem do cliente): mesmo gerador, imagem reaproveitada
  const msgs2 = montarMsgs([{ de: 'cliente', texto: 'me manda uma imagem do kettlebell emborrachado 16kg' }, { de: 'nos', texto: '[Imagem IA: https://img/ilustracao.png]\nIlustração gerada por IA de Kettlebell Emborrachado 16kg. Não é foto real.', status: 'erro' }, { de: 'cliente', texto: 'me manda a imagem do kettlebell emborrachado 16kg' }]);
  msgs2[3].tipo = 'imagem';
  const c2 = cenario(msgs2, { ctx: { geradorIa: true } });
  const r2 = await atenderLead(c2.ctx);
  ok(r2.motivo === 'imagem_enviada' && c2.out.gerou === 0 && c2.out.imagens.length === 1, 'reaproveitou sem gerar de novo: ' + r2.motivo);

  // envio incerto (exceção/timeout): linha fica "pendente" e a próxima tentativa não reenvia
  const c3 = cenario(montarMsgs([{ de: 'cliente', texto: 'me manda uma imagem do kettlebell emborrachado 16kg' }]), {
    ctx: { geradorIa: true, enviarImagem: async () => { throw new Error('timeout'); } }
  });
  const r3 = await atenderLead(c3.ctx);
  ok(r3.motivo === 'imagem_falhou' && c3.t.CRMMensagem.find((m: any) => m.tipo === 'imagem').status === 'pendente', 'incerto fica pendente');
  const msgs4 = montarMsgs([{ de: 'cliente', texto: 'me manda uma imagem do kettlebell emborrachado 16kg' }, { de: 'nos', texto: '[Imagem IA: https://img/ilustracao.png]\nIlustração gerada por IA de Kettlebell Emborrachado 16kg. Não é foto real.', status: 'pendente' }, { de: 'cliente', texto: 'me manda a imagem do kettlebell emborrachado 16kg' }]);
  msgs4[3].tipo = 'imagem';
  const c4 = cenario(msgs4, { ctx: { geradorIa: true } });
  const r4 = await atenderLead(c4.ctx);
  ok(r4.motivo === 'imagem_incerta' && c4.out.imagens.length === 0 && c4.out.gerou === 0, 'não reenvia às cegas: ' + r4.motivo);
});

Deno.test('"não achei" + cliente responde com o nome: mantém o pedido de foto real e manda a foto (não ilustração)', async () => {
  const q = 'Não achei "esteira ergometrica" no catálogo. Qual foto você quer ver? Me diz o nome ou o código do produto.';
  const c = cenario(montarMsgs([{ de: 'cliente', texto: 'tem foto real da esteira ergométrica?' }]));
  const r = await atenderLead(c.ctx);
  ok(r.motivo === 'imagem_perguntou' && c.out.textos[0] === q, 'perguntou: ' + (c.out.textos[0] || r.motivo));
  const msgs2 = montarMsgs([{ de: 'cliente', texto: 'tem foto real da esteira ergométrica?' }, { de: 'nos', texto: q }, { de: 'cliente', texto: 'anilha vazada injetado olimpica 10 kg' }]);
  const c2 = cenario(msgs2);
  const r2 = await atenderLead(c2.ctx);
  ok(r2.motivo === 'imagem_enviada' && c2.out.imagens.length === 1, 'enviou a foto real: ' + r2.motivo);
  ok(c2.out.imagens[0].legenda === 'Anilha Vazada Injetado Olímpica 10kg — foto do catálogo', 'legenda: ' + c2.out.imagens[0].legenda);
  ok(c2.out.gerou === 0, 'não gerou ilustração');
});

Deno.test('preço, saudação e lista não geram imagem; catálogo de outra empresa não aparece', async () => {
  const p = cenario(montarMsgs([{ de: 'cliente', texto: 'quanto custa a anilha 10 kg? me manda uma foto' }]));
  const r = await atenderLead(p.ctx);
  ok(r.motivo !== 'imagem_enviada' && p.out.imagens.length === 0 && p.out.gerou === 0, 'pergunta de preço não gera imagem: ' + r.motivo);
  const g = cenario(montarMsgs([{ de: 'cliente', texto: 'oi' }]));
  const rg = await atenderLead(g.ctx);
  ok(g.out.imagens.length === 0 && rg.motivo !== 'imagem_enviada', 'saudação não gera imagem');
  // item que só existe no catálogo da outra empresa (u2) não é encontrado na conta u1
  const o = cenario(montarMsgs([{ de: 'cliente', texto: 'me manda a foto da anilha sextavada 10 kg' }]));
  const ro = await atenderLead(o.ctx);
  ok(ro.motivo === 'imagem_perguntou' && o.out.imagens.length === 0 && /Não achei "anilha sextavada 10 kg"/.test(o.out.textos[0] || ''), 'isola o catálogo por empresa: ' + (o.out.textos[0] || ro.motivo));
});