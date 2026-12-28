// deno test -A --no-check base44/shared/fechamentoOrcamento.test.ts   (offline: envio simulado)
// Fechamento do fluxo de orçamento automático (23/12/2026): testes (a)-(d) pedidos pelo dono,
// com banco, catálogo, tabela de frete e PDF simulados. Nada sai para cliente real.
import { atenderLead, MSG_PEDIR_DADOS, MSG_CONFIRMAR_RETIRADA } from './vendedorLead.ts';

function ok(c: boolean, m: string) { if (!c) throw new Error('falhou: ' + m); }
const TEL = '5531972070371';
let seq = 0;

function baseFake(opts: { tabela?: boolean; semPreco?: boolean } = {}) {
  const tenant = 'u' + (++seq);
  const t: Record<string, any[]> = { ProductTemplate: [], SupplierProduct: [], TabelaFrete: [], Cliente: [], ClienteFiscal: [], Pedido: [], CRMConversa: [], CRMMensagem: [], CRMAlerta: [], CRMBotPausa: [] };
  let n = 0;
  const produto = (nome: string, cod: string, peso: number, preco: number | null) => {
    const id = 'pt' + (++n);
    t.ProductTemplate.push({ id, nome, cod, peso_kg: peso, und: 'peça', ativo: true });
    if (preco !== null) t.SupplierProduct.push({ id: 'sp' + n, supplier_id: tenant, product_id: id, preco, margem: 0, disponivel: true, preco_fabricante: 1 });
  };
  produto('Anilha Vazada Pintado 25kg', 'AVP25', 25, 34.1);
  produto('Anilha Vazada Emborrachado 25kg', 'AVE25', 25, 39.9);
  produto('Anilha Vazada Pintado 10kg', 'AVP10', 10, opts.semPreco ? null : 14);
  if (opts.tabela !== false) t.TabelaFrete.push({ id: 'f1', estado: 'MG', valor_minimo: 450, peso_limite: 500, preco_kg_capital: 1.2, preco_kg_interior: 1.3, ativo: true });
  const casa = (r: any, q: any) => Object.entries(q).every(([k, v]) => {
    if (v && typeof v === 'object' && '$in' in v) return (v as any).$in.includes(r[k]);
    return r[k] === v;
  });
  const entidade = (nome: string) => ({
    filter: async (q: any, sort?: string, lim = 50, skip = 0) => {
      let rows = (t[nome] || []).filter((r) => casa(r, q));
      if (sort) { const d = sort.startsWith('-') ? -1 : 1; const f = sort.replace('-', ''); rows = [...rows].sort((a, b) => (String(a[f] || '') < String(b[f] || '') ? -1 : 1) * d); }
      return rows.slice(skip, skip + lim).map((r) => ({ ...r }));
    },
    create: async (d: any) => { const r = { id: nome + (++n), created_date: new Date(Date.now() + n).toISOString(), ...d }; t[nome].push(r); return { ...r }; },
    update: async (id: string, d: any) => { const r = t[nome].find((x) => x.id === id); if (r) Object.assign(r, d); return r ? { ...r } : null; },
    delete: async (id: string) => { t[nome] = t[nome].filter((x) => x.id !== id); }
  });
  const base44 = { asServiceRole: { entities: new Proxy({}, { get: (_x, nome: string) => entidade(nome) }), integrations: { Core: { InvokeLLM: async () => { throw new Error('IA não deveria ser chamada'); } } } } };
  return { tenant, t, base44, db: base44.asServiceRole.entities };
}

globalThis.fetch = (async (url: any) => {
  const s = String(url);
  if (s.includes('/api/cep/v2/30110000')) return new Response(JSON.stringify({ city: 'Belo Horizonte', state: 'MG' }), { status: 200 });
  if (s.includes('/api/cep/v2/22041001')) return new Response(JSON.stringify({ city: 'Rio de Janeiro', state: 'RJ' }), { status: 200 });
  return new Response('{}', { status: 404 });
}) as any;

const CLIENTE_OK = { id: 'cl1', nome: 'MIC TRANSPORTES LTDA', cpf_cnpj: '05594733000115', telefone: '31972070371', endereco: 'Rua A, 10', cidade: 'Belo Horizonte', estado: 'MG', cep: '30110-000' };
const linha = (descricao: string, quantidade: number) => ({ descricao, quantidade, quantidade_informada: true, unidade_pedida: '' });
const lido = (o: any = {}) => ({
  acao: 'orcamento', cliente: { cpf_cnpj: '', nome: '', cidade: '', estado: '', telefone: '', cep: '' },
  cep_entrega: '', itens: [], frete_informado: -1, pergunta: '', endereco: '', retirada: '', ...o
});

function cenario(opts: { tabela?: boolean; semPreco?: boolean; cliente?: any; conversa?: any; boasVindas?: boolean } = {}) {
  const b = baseFake(opts);
  const base = Date.now() - 60000;
  const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '');
  b.t.CRMConversa.push({ id: 'c1', owner_id: b.tenant, etapa: 'novo', telefone: TEL, nome_contato: 'Carlos', ativo: true, ...(opts.conversa || {}) });
  if (opts.cliente) b.t.Cliente.push({ fornecedor_id: b.tenant, ativo: true, ...opts.cliente });
  b.t.CRMMensagem.push(
    { id: 'm0', owner_id: b.tenant, conversa_id: 'c1', direcao: 'recebida', origem: 'waha', conteudo: 'quero a tabela de atacado', meta_message_id: 'w0', status: 'recebida', created_date: iso(base) },
    { id: 'bv', owner_id: b.tenant, conversa_id: 'c1', direcao: 'enviada', origem: 'sistema', conteudo: '[PDF: Tabela.pdf]\nOlá!', status: 'enviada', created_date: iso(base + 2000) }
  );
  const conversa = b.t.CRMConversa[0];
  const out: any = { textos: [], pdfs: [], avisos: [], htmls: [], prompts: [] };
  let turno = 0;
  const ctx: any = {
    db: b.db, base44: b.base44,
    owner: { id: b.tenant, empresa: 'MuscularFit', condicoes_pagamento: '3x sem juros', prazo_producao: '15 dias' },
    conversa, messageId: '',
    enviarTexto: async (texto: string) => { out.textos.push(texto); return { ok: true, id: 't' + out.textos.length, error: '' }; },
    enviarPdf: async (_bytes: Uint8Array, nome: string, legenda: string) => { out.pdfs.push({ nome, legenda }); return { ok: true, id: 'p' + out.pdfs.length, error: '' }; },
    pdfCfg: { url: 'x', user: 'u', pass: 'p' },
    avisarDono: async (a: any[]) => { out.avisos.push(...a); },
    esperar: async () => {},
    deps: {
      ler: async (prompt: string) => { out.prompts.push(prompt); return structuredClone(ctx._lido); },
      consultarCnpj: async () => null,
      consultarCep: async (cep: string) => {
        const d = String(cep).replace(/\D/g, '');
        return d === '30110000' ? { cidade: 'Belo Horizonte', estado: 'MG', cep: '30110-000' }
          : d === '22041001' ? { cidade: 'Rio de Janeiro', estado: 'RJ', cep: '22041-001' } : null;
      },
      pdf: async (html: string) => { out.htmls.push(html); return new Uint8Array([37, 80, 68, 70]); }
    }
  };
  const turnoFn = async (texto: string, respostaIA: any, messageId?: string) => {
    turno++;
    const mid = messageId || ('w' + turno);
    b.t.CRMMensagem.push({ id: 'r' + turno, owner_id: b.tenant, conversa_id: 'c1', direcao: 'recebida', origem: 'waha', conteudo: texto, meta_message_id: mid, status: 'recebida', created_date: iso(base + 10000 + turno * 1000) });
    ctx.messageId = mid;
    ctx._lido = respostaIA;
    return await atenderLead(ctx);
  };
  return { ...b, ctx, out, conversa, turno: turnoFn, boasVindasPendente: Boolean(opts.boasVindas) };
}

Deno.test('(a) lead já cadastrado com CEP e lista completa recebe um único PDF correto', async () => {
  const c = cenario({ cliente: CLIENTE_OK, conversa: { cliente_id: 'cl1' } });
  const res = await c.turno('10 anilhas vazadas pintadas de 25kg', lido({ itens: [linha('anilha vazada pintada 25kg', 10)] }));
  ok(res.motivo === 'orcamento_pdf', 'enviou: ' + res.motivo);
  ok(c.out.pdfs.length === 1 && c.out.textos.length === 0, 'uma única resposta: o PDF');
  ok(/^Orçamento ORC-.*\.pdf$/.test(c.out.pdfs[0].nome), c.out.pdfs[0].nome);
  const html = c.out.htmls[0];
  ok(html.includes('MIC TRANSPORTES LTDA') && html.includes('Anilha Vazada Pintado 25kg'), 'cliente e item no PDF');
  ok(html.includes('R$ 34,10') && html.includes('R$ 341,00') && html.includes('R$ 450,00') && html.includes('R$ 791,00'), 'preço, subtotal, frete e total no PDF');
  ok(/Emitido em \d{2}\/\d{2}\/\d{4}/.test(html) && /Válido até \d{2}\/\d{2}\/\d{4}/.test(html), 'emissão e validade no PDF');
  ok(c.t.Pedido.length === 1 && c.t.Pedido[0].tipo === 'orcamento' && c.t.Pedido[0].status === 'pendente' && c.t.Pedido[0].total === 791, 'um orçamento pendente, sem venda');
  ok(c.t.Cliente.length === 1, 'não duplicou o cliente');
  ok(!c.out.prompts[0].includes('me envia o CNPJ'), 'não pediu documento de novo');
});

Deno.test('(a2) primeira mensagem com pedido claro: só o PDF, sem saudação e sem segunda resposta', async () => {
  const c = cenario({ cliente: CLIENTE_OK, conversa: { cliente_id: 'cl1' } });
  c.ctx.boasVindasPendente = true;
  const res = await c.turno('10 anilhas vazadas pintadas de 25kg', lido({ itens: [linha('anilha vazada pintada 25kg', 10)] }));
  ok(res.motivo === 'orcamento_pdf' && c.out.pdfs.length === 1 && c.out.textos.length === 0, 'só o PDF');
});

Deno.test('(a3) item sem correspondência sai do orçamento, fica não cotado e o PDF sai sem alerta de parada', async () => {
  const c = cenario({ cliente: CLIENTE_OK, conversa: { cliente_id: 'cl1' } });
  const res = await c.turno('2 anilhas vazadas pintadas de 25kg e 1 esteira', lido({
    itens: [linha('anilha vazada pintada 25kg', 2), linha('esteira', 1)]
  }));
  ok(res.motivo === 'orcamento_pdf', 'enviou: ' + res.motivo);
  ok(c.out.pdfs.length === 1 && c.out.textos.length === 0 && c.out.avisos.length === 0, 'uma resposta, sem alerta de parada');
  ok(c.t.Pedido.length === 1 && c.t.Pedido[0].itens.length === 1 && c.t.Pedido[0].itens[0].cod === 'AVP25', 'item sem correspondência ficou fora');
  ok(c.t.Pedido[0].observacoes.includes('Não cotado:') && c.t.Pedido[0].observacoes.includes('esteira'), 'não cotado nas observações');
  ok(c.out.pdfs[0].legenda.includes('Não cotado:') && c.out.pdfs[0].legenda.includes('esteira'), 'não cotado citado na mensagem');
});

Deno.test('(a4) quantidade faltando pergunta só a quantidade e não envia PDF', async () => {
  const c = cenario({ cliente: CLIENTE_OK, conversa: { cliente_id: 'cl1' } });
  const res = await c.turno('2 anilhas vazadas pintadas de 25kg', lido({
    itens: [{ ...linha('anilha vazada pintada 25kg', 1), quantidade_informada: false }]
  }));
  ok(res.motivo === 'perguntou_quantidade', 'perguntou: ' + res.motivo);
  ok(c.out.textos.length === 1 && c.out.textos[0] === 'Qual a quantidade de anilha vazada pintada 25kg?', 'pergunta curta: ' + c.out.textos.join(' | '));
  ok(c.out.pdfs.length === 0 && c.t.Pedido.length === 0 && c.out.avisos.length === 0, 'sem PDF, sem orçamento e sem alerta de parada');
});

Deno.test('(b) lead novo sem CEP e com acabamento ambíguo recebe perguntas e só recebe o PDF depois de responder', async () => {
  const c = cenario();
  const r1 = await c.turno('10 anilhas vazadas 25kg', lido({ itens: [linha('anilha vazada 25kg', 10)] }));
  ok(r1.motivo === 'pedir_dados' && c.out.textos[0] === MSG_PEDIR_DADOS && c.out.pdfs.length === 0, 'pediu nome/CEP antes de orçar');
  const r2 = await c.turno('Meu nome é João Silva, CEP 30110-000, 10 anilhas vazadas 25kg',
    lido({ cliente: { cpf_cnpj: '', nome: 'João Silva', cidade: '', estado: '', telefone: '', cep: '30110000' }, itens: [linha('anilha vazada 25kg', 10)] }));
  ok(r2.motivo === 'perguntou' && c.out.textos.length === 2 && c.out.pdfs.length === 0, 'perguntou o acabamento: ' + r2.motivo);
  ok(/tem mais de um produto|Usar "/.test(c.out.textos[1]) && /Emborrachado/.test(c.out.textos[1]) && /Pintado/.test(c.out.textos[1]), 'pergunta com as opções: ' + c.out.textos[1]);
  const r3 = await c.turno('pintada', lido({ cliente: { cpf_cnpj: '', nome: 'João Silva', cidade: '', estado: '', telefone: '', cep: '30110000' }, itens: [linha('anilha vazada pintada 25kg', 10)] }));
  ok(r3.motivo === 'orcamento_pdf' && c.out.pdfs.length === 1 && c.out.textos.length === 2, 'só depois de responder: ' + r3.motivo);
  ok(c.out.htmls[0].includes('Anilha Vazada Pintado 25kg') && c.out.htmls[0].includes('R$ 791,00'), 'PDF com o item escolhido');
});

Deno.test('(c1) frete sem tabela vai para revisão, sem envio', async () => {
  const c = cenario({ tabela: false, cliente: CLIENTE_OK, conversa: { cliente_id: 'cl1' } });
  const res = await c.turno('10 anilhas vazadas pintadas de 25kg', lido({ itens: [linha('anilha vazada pintada 25kg', 10)] }));
  ok(res.motivo === 'escalou' && c.out.pdfs.length === 0 && c.out.textos.length === 0 && c.t.Pedido.length === 0, 'revisão sem envio');
  ok(c.out.avisos.length === 1 && /Sem tabela de frete/i.test(c.out.avisos[0].detalhe), 'dono avisado da lacuna');
});

Deno.test('(c2) preço ausente no orçamento vai para revisão, sem envio', async () => {
  const c = cenario({ cliente: CLIENTE_OK, conversa: { cliente_id: 'cl1' } });
  c.ctx.deps.montar = async () => ({
    pronto: true, perguntas: [], nao_cotados: [], revisar: [], frete: 450, frete_origem: 'tabela MG piso até 500 kg, 250 kg',
    ressalvas: [], subtotal: 0, total: 450, peso_total: 250,
    itens: [{ product_id: 'pt1', cod: 'AVP25', nome: 'Anilha Vazada Pintado 25kg', quantidade: 10, preco_unitario: 0, subtotal: 0 }],
    cliente: { id: 'cl1', nome: 'MIC TRANSPORTES LTDA', cidade: 'Belo Horizonte', estado: 'MG' }
  });
  const res = await c.turno('10 anilhas vazadas pintadas de 25kg', lido({ itens: [linha('anilha vazada pintada 25kg', 10)] }));
  ok(res.motivo === 'escalou' && c.out.pdfs.length === 0 && c.t.Pedido.length === 0, 'preço ausente não sai: ' + res.motivo);
  ok(c.out.avisos.some((a) => /sem preço/i.test(a.detalhe)), 'dono avisado');
});

Deno.test('(c3) PDF divergente do registro vai para revisão, sem envio', async () => {
  const c = cenario({ cliente: CLIENTE_OK, conversa: { cliente_id: 'cl1' } });
  c.ctx.deps.gravar = async () => ({
    pedido: {
      id: 'p1', numero_pedido: 'ORC-1', cliente_id: 'cl1', cliente_nome: 'MIC TRANSPORTES LTDA', data_pedido: '2026-12-23',
      itens: [{ cod: 'AVP25', nome: 'Anilha Vazada Pintado 25kg', quantidade: 10, preco_unitario: 34.1, subtotal: 341 }],
      subtotal: 341, frete: 450, total: 999
    },
    divergencias: []
  });
  const res = await c.turno('10 anilhas vazadas pintadas de 25kg', lido({ itens: [linha('anilha vazada pintada 25kg', 10)] }));
  ok(res.motivo === 'revisao_pdf' && c.out.pdfs.length === 0 && c.out.textos.length === 0, 'divergente não sai: ' + res.motivo);
  ok(c.out.avisos.some((a) => /total diferente do registro/i.test(a.detalhe)), 'divergência registrada');
});

Deno.test('(d1) mensagem repetida não provoca segundo envio', async () => {
  const c = cenario({ cliente: CLIENTE_OK, conversa: { cliente_id: 'cl1' } });
  const res1 = await c.turno('10 anilhas vazadas pintadas de 25kg', lido({ itens: [linha('anilha vazada pintada 25kg', 10)] }), 'w1');
  ok(res1.motivo === 'orcamento_pdf' && c.out.pdfs.length === 1, 'primeiro envio');
  const res2 = await c.turno('10 anilhas vazadas pintadas de 25kg', lido({ itens: [linha('anilha vazada pintada 25kg', 10)] }), 'w1');
  ok(res2.motivo !== 'orcamento_pdf' && c.out.pdfs.length === 1, 'repetida não reenviou: ' + res2.motivo);
});

Deno.test('(d2) cliente de outra empresa não é usado nem dispara envio', async () => {
  const c = cenario({ conversa: {} });
  c.t.Cliente.push({ id: 'clB', fornecedor_id: 'outra-empresa', ativo: true, nome: 'OUTRA EMPRESA', cpf_cnpj: '11222333000181', telefone: '31972070371', cidade: 'Belo Horizonte', estado: 'MG', cep: '30110-000' });
  const res = await c.turno('10 anilhas vazadas pintadas de 25kg', lido({ itens: [linha('anilha vazada pintada 25kg', 10)] }));
  ok(res.motivo === 'pedir_dados' && c.out.pdfs.length === 0 && c.t.Pedido.length === 0, 'sem dados da outra empresa: ' + res.motivo);
  ok(!c.out.htmls.join('').includes('OUTRA EMPRESA'), 'nada da outra empresa');
});

Deno.test('(d3) tomada humana no painel (Assumir conversa) não provoca disparo', async () => {
  const c = cenario({ cliente: CLIENTE_OK, conversa: { cliente_id: 'cl1' } });
  c.t.CRMBotPausa.push({ id: 'bp1', owner_id: c.tenant, conversa_id: 'c1', silenciado: true });
  const res = await c.turno('10 anilhas vazadas pintadas de 25kg', lido({ itens: [linha('anilha vazada pintada 25kg', 10)] }));
  ok(res.motivo === 'humano' && c.out.pdfs.length === 0 && c.out.textos.length === 0 && c.t.Pedido.length === 0, 'humano assumiu: ' + res.motivo);
});

Deno.test('retirada: só zera o frete depois da confirmação do cliente', async () => {
  const c = cenario({ cliente: CLIENTE_OK, conversa: { cliente_id: 'cl1' } });
  const r1 = await c.turno('10 anilhas vazadas pintadas de 25kg, quero retirar', lido({ retirada: 'retirada', itens: [linha('anilha vazada pintada 25kg', 10)] }));
  ok(r1.motivo === 'retirada_confirmar' && c.out.textos[0] === MSG_CONFIRMAR_RETIRADA && c.out.pdfs.length === 0, 'pediu confirmação');
  const r2 = await c.turno('sim, confirmo', lido({ retirada: 'retirada', itens: [linha('anilha vazada pintada 25kg', 10)] }));
  ok(r2.motivo === 'orcamento_pdf' && c.out.pdfs.length === 1, 'enviou após confirmar: ' + r2.motivo);
  ok(c.out.pdfs[0].legenda.includes('retirada no local (sem frete)') && c.t.Pedido[0].frete === 0 && c.t.Pedido[0].total === 341, 'frete zero só com confirmação');
});