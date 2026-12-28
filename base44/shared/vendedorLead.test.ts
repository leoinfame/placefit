// Rodar a partir da raiz do app:  deno test -A --no-check base44/shared/vendedorLead.test.ts
// Item 023 fase 2: vendedor automático do lead. IA, motor, gravação e PDF simulados; regras reais.
// 22/12/2026 (autoatendimento): sem "estou conferindo"; uma resposta por mensagem; retorno preparado
// para aprovação manual (envio automático só com CRM_ORCAMENTO_ENVIO_AUTOMATICO=on).
import { decidir, humanoAssumiu, legendaOrcamento, observacoesCliente, atenderLead, MSG_PEDIR_DADOS, MSG_PEDIR_LISTA } from './vendedorLead.ts';
import { montarHtmlPedido } from './pedidoPdfHtml.js';

function ok(c: boolean, m: string) { if (!c) throw new Error('falhou: ' + m); }
const item = (d = 'anilha vazada pintada 25kg', q = 2) => ({ descricao: d, quantidade: q });
const rOk = () => ({ pronto: true, perguntas: [], nao_cotados: [], subtotal: 341, frete: 450, frete_origem: 'tabela MG piso até 500 kg, 50 kg', ressalvas: [], total: 791, itens: [{ nome: 'Anilha', quantidade: 2, subtotal: 341 }], cliente: { id: 'cl1', nome: 'MIC', cidade: 'Belo Horizonte', estado: 'MG' }, composicoes: [], suposicoes: [], peso_total: 50 });

Deno.test('decidir: lista sem documento pede dados; documento sem lista pede lista; nada = silêncio', () => {
  ok(decidir({ itens: [item()], cliente: {} }, null).acao === 'pedir_dados', 'pede CNPJ');
  ok(decidir({ itens: [], cliente: { cpf_cnpj: '05594733000115' } }, null).acao === 'pedir_lista', 'pede lista');
  ok(decidir({ itens: [], cliente: {} }, null).acao === 'nada', 'só conversa');
  ok(decidir({ itens: [], cliente: {}, pergunta: 'Vocês parcelam?' }, null).acao === 'humano', 'pergunta vai pro dono');
});

Deno.test('decidir: só envia sozinho quando está tudo claro', () => {
  const ped = { itens: [item()], cliente: { cpf_cnpj: '05594733000115' } };
  ok(decidir(ped, rOk()).acao === 'enviar', 'claro → envia');
  ok(decidir(ped, { ...rOk(), nao_cotados: ['esteira'] }).acao === 'enviar', 'item fora do catálogo fica não cotado e não bloqueia');
  ok(decidir(ped, { ...rOk(), revisar: ['"kettlebell 5, 10 e 15 kg": mais de uma linha atende (escolhida: "Kettlebell Pintado").'] }).acao === 'enviar', 'escolha de linha já feita não bloqueia');
  ok(decidir(ped, { ...rOk(), semQuantidade: ['Halter Sextavado Pintado 5kg'] }).acao === 'perguntar', 'quantidade faltando → pergunta curta');
  ok(decidir(ped, { ...rOk(), frete: null, frete_origem: '', pronto: false, perguntas: ['Sem tabela de frete pra AM. Qual o valor do frete?'] }).acao === 'revisar', 'sem frete → dono');
  ok(decidir(ped, { ...rOk(), perguntas: ['"anilha 25": usar "Anilha Vazada Pintado 25kg"?'], pronto: false }).acao === 'perguntar', 'item ambíguo → pergunta objetiva ao cliente');
  ok(decidir(ped, { ...rOk(), revisar: ['"anilha 25" virou "Anilha Vazada Pintado 25kg" por suposição'], pronto: true }).acao === 'revisar', 'suposição nossa → dono');
  const pf = { itens: [item()], cliente: { cpf_cnpj: '12345678901' } };
  ok(decidir(pf, { ...rOk(), pronto: false, perguntas: ['Cliente novo, sem cadastro público. Me passa: cidade/UF ou CEP.'] }).acao === 'pedir_dados', 'pessoa física sem CEP → pede ao cliente');
});

Deno.test('humano assumiu: mensagem digitada no celular para o robô; eco do sistema não', () => {
  const bv = '2026-11-03T10:00:00';
  const sis = { origem: 'sistema', direcao: 'enviada', conteudo: 'Olá! Aqui é o Léo da MuscularFit, obrigado pelo contato.', created_date: bv };
  ok(!humanoAssumiu([sis, { origem: 'waha', direcao: 'enviada', conteudo: 'Olá! Aqui é o Léo da MuscularFit, obrigado pelo contato.', created_date: '2026-11-03T10:00:01' }], bv), 'eco não conta');
  ok(!humanoAssumiu([sis, { origem: 'waha', direcao: 'enviada', conteudo: '[Mídia]', created_date: '2026-11-03T10:00:01' }], bv), 'eco do PDF não conta');
  ok(humanoAssumiu([sis, { origem: 'waha', direcao: 'enviada', conteudo: 'Oi Carlos, te ligo já', created_date: '2026-11-03T10:05:00' }], bv), 'pessoa digitou');
});

Deno.test('legenda e observações do PDF do cliente (sem nota interna)', () => {
  const l = legendaOrcamento('Carlos Silva', 'ORC-1', 791, 'Belo Horizonte', 'MG');
  ok(l.startsWith('Carlos, segue o seu orçamento ORC-1.') && l.includes('R$ 791,00') && l.includes('Belo Horizonte/MG'), 'legenda');
  const o = observacoesCliente({ condicoes_pagamento: '3x sem juros', prazo_producao: 'até 15 dias' }, rOk());
  ok(o.includes('3x sem juros') && o.includes('Belo Horizonte/MG') && !/gerente|Ressalva|Suposi|Receita/i.test(o), 'só condições');
  const o2 = observacoesCliente({}, { ...rOk(), nao_cotados: ['"esteira": sem correspondência no catálogo.'], revisar: ['"kettlebell 5, 10 e 15 kg": mais de uma linha atende (escolhida: "Kettlebell Pintado").'] });
  ok(o2.includes('Não cotado:') && o2.includes('esteira') && o2.includes('Opção adotada') && o2.includes('Kettlebell Pintado'), 'não cotado e escolha de linha nas observações');
  const l2 = legendaOrcamento('Carlos Silva', 'ORC-1', 791, 'Belo Horizonte', 'MG', false, ['"esteira": sem correspondência no catálogo.']);
  ok(l2.includes('Não cotado:') && l2.includes('esteira'), 'não cotado citado na mensagem ao cliente');
  const html = montarHtmlPedido({ pedido: { numero_pedido: 'ORC-1', data_pedido: '2026-11-03', itens: [{ cod: 'AVP25', nome: 'Anilha', quantidade: 2, preco_unitario: 170.5, subtotal: 341 }], subtotal: 341, frete: 450, total: 791, observacoes: o },
    user: { empresa: 'MuscularFit', logomarca: 'https://x/logo.png' }, cliente: { nome: 'MIC TRANSPORTES', observacoes: '' }, tipo: 'orcamento', pesoTotal: 50, colors: { primary: 'var(--pf-primary, #1e3a5f)' }, extraHead: '<script>window.__pronto=true</script>' });
  ok(html.includes('ORÇAMENTO') && html.includes('MIC TRANSPORTES') && html.includes('R$ 791,00') && html.includes('window.__pronto'), 'PDF do painel com o pedido');
});

// ── fluxo completo com banco em memória ──
function banco(seed: Record<string, any[]>) {
  const t: Record<string, any[]> = {};
  let n = 0;
  const casa = (r: any, q: any) => Object.entries(q).every(([k, v]) => (r[k] ?? '') === v);
  const db: any = {};
  for (const e of ['CRMMensagem', 'CRMConversa', 'CRMAlerta', 'Cliente', 'Pedido']) {
    t[e] = (seed[e] || []).map((r) => ({ ...r }));
    db[e] = {
      async filter(q: any, sort?: string, lim = 1000) {
        let rows = t[e].filter((r) => casa(r, q));
        if (sort) { const d = sort.startsWith('-'); const f = sort.replace('-', ''); rows = [...rows].sort((a, b) => (String(a[f]) < String(b[f]) ? -1 : 1) * (d ? -1 : 1)); }
        return rows.slice(0, lim).map((r) => ({ ...r }));
      },
      async create(dd: any) { const r = { id: e + ++n, created_date: new Date(Date.now() + n).toISOString().replace('Z', ''), ...dd }; t[e].push(r); return { ...r }; },
      async update(id: string, p: any) { Object.assign(t[e].find((r) => r.id === id) || {}, p); }
    };
  }
  return { db, t };
}

function cenario(textos: string[], pedidoLido: any, r: any, opts: { cliente?: any; conversa?: any } = {}) {
  const base = Date.now() - 60000;
  const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '');
  const msgs = [
    { id: 'm0', conversa_id: 'c1', direcao: 'recebida', origem: 'waha', conteudo: 'quero a tabela de atacado', meta_message_id: 'w0', created_date: iso(base) },
    { id: 'bv', conversa_id: 'c1', direcao: 'enviada', origem: 'sistema', conteudo: '[PDF: Tabela.pdf]\nOlá!', created_date: iso(base + 2000) },
    ...textos.map((x, i) => ({ id: 'r' + i, conversa_id: 'c1', direcao: 'recebida', origem: 'waha', conteudo: x, meta_message_id: 'w' + (i + 1), created_date: iso(base + 10000 + i * 1000) }))
  ];
  const { db, t } = banco({
    CRMMensagem: msgs,
    CRMConversa: [{ id: 'c1', etapa: 'novo', ...(opts.conversa || {}) }],
    Cliente: opts.cliente ? [opts.cliente] : [{ id: 'cl1', nome: 'MIC TRANSPORTES', observacoes: 'Telefone da Receita: 3133333333' }]
  });
  const out: any = { textos: [], pdfs: [], avisos: [], gravou: 0, html: '' };
  const ctx: any = {
    db, base44: {}, owner: { id: 'u1', empresa: 'MuscularFit', condicoes_pagamento: '3x' },
    conversa: { id: 'c1', etapa: 'novo', telefone: '5531972070371', nome_contato: 'Carlos' }, messageId: 'w' + textos.length,
    enviarTexto: async (x: string) => { out.textos.push(x); return { ok: true, id: 'out' + out.textos.length, error: '' }; },
    enviarPdf: async (_b: Uint8Array, nome: string, leg: string) => { out.pdfs.push({ nome, leg }); return { ok: true, id: 'pdf1', error: '' }; },
    pdfCfg: { url: 'x', user: 'u', pass: 'p' },
    avisarDono: async (a: any[]) => { out.avisos.push(...a); },
    esperar: async () => {},
    deps: {
      ler: async (prompt: string) => { out.prompt = prompt; return structuredClone(pedidoLido); },
      montar: async () => r,
      gravar: async (_rr: any, op: any) => {
        out.gravou++;
        return {
          pedido: {
            id: 'p1', numero_pedido: 'ORC-9', cliente_id: r?.cliente?.id || 'cl1', cliente_nome: r?.cliente?.nome || 'MIC TRANSPORTES',
            total: r?.total ?? 791, subtotal: r?.subtotal ?? (r?.itens || []).reduce((s: number, i: any) => s + (Number(i.subtotal) || 0), 0), frete: r?.frete ?? 450,
            itens: (r?.itens || []).map((i: any, n: number) => ({
              cod: 'COD' + (n + 1), nome: i.nome, quantidade: i.quantidade,
              preco_unitario: (Number(i.subtotal) || 0) / (Number(i.quantidade) || 1), subtotal: i.subtotal
            })),
            data_pedido: '2026-11-03',
            observacoes: op?.observacoes || ''
          },
          divergencias: []
        };
      },
      pdf: async (html: string) => { out.html = html; return new Uint8Array([37, 80, 68, 70]); }
    }
  };
  return { ctx, out, t };
}

Deno.test('fluxo: pedido completo → orçamento salvo 1x, PDF gerado e retorno preparado (aprovação manual, nada enviado)', async () => {
  const { ctx, out, t } = cenario(['10 anilhas vazadas pintadas de 25kg', '05594733000115'],
    { acao: 'orcamento', cliente: { cpf_cnpj: '05594733000115' }, itens: [item('anilha vazada pintada 25kg', 10)], pergunta: '', endereco: '' }, rOk());
  ctx.envioAutomatico = false; // aprovação manual (fluxo fora da exceção)
  const res = await atenderLead(ctx);
  ok(res.motivo === 'orcamento_preparado', 'retorno preparado: ' + res.motivo);
  ok(out.gravou === 1 && out.pdfs.length === 0 && out.textos.length === 0, 'gravou 1x, nada foi enviado ao cliente');
  ok(out.html.includes('ORÇAMENTO') && !out.html.includes('Telefone da Receita'), 'PDF nativo gerado, sem nota interna');
  ok(out.prompt.includes('10 anilhas vazadas') && out.prompt.includes('quero a tabela'), 'leu as mensagens do cliente, incluindo a 1ª');
  const alerta = t.CRMAlerta.find((a) => a.chave === 'orcamento_preparado:p1');
  ok(!!alerta && alerta.whatsapp_status === 'so_painel' && alerta.detalhe.includes('Nada foi enviado ao cliente') && alerta.detalhe.includes('ORC-9'), 'retorno preparado no painel');
  ok(!alerta.detalhe.includes('05594733000115'), 'documento mascarado no alerta');
  ok(out.avisos.length === 0, 'sem aviso urgente ao dono');
  ok(t.CRMConversa[0].cliente_id === 'cl1', 'conversa ligada ao cliente');
  const rasc = JSON.parse(t.CRMConversa[0].rascunho_orcamento);
  ok(rasc.gravado_id === 'p1' && rasc.lead === true, 'pedido ativo guardado na conversa');
});

Deno.test('fluxo: reentrega da mesma mensagem não prepara nem avisa de novo', async () => {
  const { ctx, out, t } = cenario(['10 anilhas vazadas pintadas de 25kg', '05594733000115'],
    { acao: 'orcamento', cliente: { cpf_cnpj: '05594733000115' }, itens: [item('anilha vazada pintada 25kg', 10)], pergunta: '', endereco: '' }, rOk());
  ctx.envioAutomatico = false;
  await atenderLead(ctx);
  ok(out.gravou === 1, 'primeira vez gravou');
  // o orçamento ficou pendente no banco: é o pedido ativo da conversa
  t.Pedido.push({ id: 'p1', fornecedor_id: 'u1', tipo: 'orcamento', status: 'pendente', total: 791, numero_pedido: 'ORC-9', cliente_id: 'cl1', created_date: new Date().toISOString() });
  const antes = t.CRMAlerta.length;
  const r2 = await atenderLead(ctx);
  ok(r2.motivo === 'ja_preparado' && t.CRMAlerta.length === antes && out.textos.length === 0 && out.pdfs.length === 0, 'nada repetido: ' + r2.motivo);
});

Deno.test('fluxo: envio automático só com autorização expressa e pedido completo', async () => {
  const { ctx, out } = cenario(['10 anilhas vazadas pintadas de 25kg', '05594733000115'],
    { acao: 'orcamento', cliente: { cpf_cnpj: '05594733000115' }, itens: [item('anilha vazada pintada 25kg', 10)], pergunta: '', endereco: '' }, rOk());
  ctx.envioAutomatico = true;
  const res = await atenderLead(ctx);
  ok(res.motivo === 'orcamento_pdf' && out.pdfs.length === 1 && out.pdfs[0].nome === 'Orçamento ORC-9.pdf' && out.pdfs[0].leg.startsWith('Carlos, segue'), 'enviou PDF com legenda');
  ok(out.textos.length === 0, 'uma única mensagem');
});

Deno.test('fluxo: item fora do catálogo → orçamento sem o item, não cotado nas observações e citado ao cliente, sem alerta de parada', async () => {
  const { ctx, out, t } = cenario(['quero 1 esteira e 2 anilhas 25kg', 'cnpj 05594733000115'],
    { acao: 'orcamento', cliente: { cpf_cnpj: '05594733000115' }, itens: [item('esteira', 1), item()], pergunta: '', endereco: '' }, { ...rOk(), nao_cotados: ['"esteira": sem correspondência no catálogo.'] });
  ctx.envioAutomatico = true;
  const res = await atenderLead(ctx);
  ok(res.motivo === 'orcamento_pdf' && out.gravou === 1 && out.pdfs.length === 1, 'gravou e enviou o orçamento: ' + res.motivo);
  ok(out.textos.length === 0, 'uma única resposta: o PDF');
  ok(out.avisos.length === 0, 'não avisa o dono como parada');
  ok(out.pdfs[0].leg.includes('Não cotado:') && out.pdfs[0].leg.includes('esteira'), 'não cotado citado na mensagem');
  ok(out.html.includes('Não cotado:') && out.html.includes('esteira'), 'não cotado nas observações do PDF');
  ok(!t.CRMAlerta.some((a) => /vendedor automático parou/i.test(a.titulo)), 'sem alerta de parada');
});

Deno.test('fluxo: escolha de linha já feita → registra nas observações e não para', async () => {
  const { ctx, out } = cenario(['1 kettlebell 5, 10 e 15 kg', 'cnpj 05594733000115'],
    { acao: 'orcamento', cliente: { cpf_cnpj: '05594733000115' }, itens: [item('kettlebell 5, 10 e 15 kg', 1)], pergunta: '', endereco: '' },
    { ...rOk(), revisar: ['"kettlebell 5, 10 e 15 kg": mais de uma linha atende (escolhida: "Kettlebell Pintado").'] });
  ctx.envioAutomatico = true;
  const res = await atenderLead(ctx);
  ok(res.motivo === 'orcamento_pdf' && out.pdfs.length === 1 && out.avisos.length === 0, 'não para e envia: ' + res.motivo);
  ok(out.html.includes('Opção adotada') && out.html.includes('Kettlebell Pintado'), 'escolha registrada nas observações');
});

Deno.test('fluxo: quantidade faltando → pergunta só a quantidade, sem orçamento e sem alerta de parada', async () => {
  const { ctx, out, t } = cenario(['10 halter sextavado pintado 5kg', 'cnpj 05594733000115'],
    { acao: 'orcamento', cliente: { cpf_cnpj: '05594733000115' }, itens: [item('halter sextavado pintado 5kg', 1)], pergunta: '', endereco: '' },
    { ...rOk(), semQuantidade: ['halter sextavado pintado 5kg'] });
  ctx.envioAutomatico = true;
  const res = await atenderLead(ctx);
  ok(res.motivo === 'perguntou_quantidade' && out.gravou === 0 && out.pdfs.length === 0 && out.avisos.length === 0, 'só pergunta: ' + res.motivo);
  ok(out.textos.length === 1 && out.textos[0] === 'Qual a quantidade de halter sextavado pintado 5kg?', 'pergunta curta só da quantidade');
  ok(!t.CRMAlerta.some((a) => /vendedor automático parou/i.test(a.titulo)), 'sem alerta de parada');
});

Deno.test('fluxo: lista sem CNPJ pede dados uma vez só; CNPJ sem lista pede a lista', async () => {
  const a = cenario(['10 anilhas 25kg'], { acao: 'orcamento', cliente: {}, itens: [item('anilha 25kg', 10)], pergunta: '', endereco: '' }, rOk());
  await atenderLead(a.ctx);
  ok(a.out.textos[0] === MSG_PEDIR_DADOS, 'pediu CNPJ ou dados de PF');
  ok(!/recebi|conferindo|analisando/i.test(a.out.textos[0]), 'sem "recebi a lista / estou analisando"');
  await atenderLead(a.ctx);
  ok(a.out.textos.length === 1, 'não repete o pedido para a mesma mensagem');
  const b = cenario(['05594733000115'], { acao: 'orcamento', cliente: { cpf_cnpj: '05594733000115' }, itens: [], pergunta: '', endereco: '' }, rOk());
  await atenderLead(b.ctx);
  ok(b.out.textos[0] === MSG_PEDIR_LISTA, 'pediu a lista');
});

Deno.test('travas: conversa pessoal, mensagem que não é a mais nova, humano no meio, etapa já orçada', async () => {
  const p = cenario(['oi'], { acao: 'consulta', cliente: {}, itens: [] }, rOk());
  p.t.CRMMensagem.splice(1, 1); // sem boas-vindas = pessoal
  ok((await atenderLead(p.ctx)).motivo === 'nao_lead', 'pessoal');
  const v = cenario(['a', 'b'], { acao: 'consulta', cliente: {}, itens: [] }, rOk());
  v.ctx.messageId = 'w1';
  ok((await atenderLead(v.ctx)).motivo === 'mais_nova', 'só a mais nova segue');
  const h = cenario(['10 anilhas'], { acao: 'orcamento', cliente: {}, itens: [item()] }, rOk());
  h.t.CRMMensagem.push({ id: 'h', conversa_id: 'c1', direcao: 'enviada', origem: 'waha', conteudo: 'Carlos, já te mando o orçamento', created_date: new Date(Date.now() - 1000).toISOString().replace('Z', '') });
  ok((await atenderLead(h.ctx)).motivo === 'humano', 'humano assumiu');
  const e = cenario(['10 anilhas'], { acao: 'orcamento', cliente: {}, itens: [item()] }, rOk());
  e.ctx.conversa.etapa = 'negociacao';
  ok((await atenderLead(e.ctx)).motivo === 'etapa', 'já em negociação: humano conduz');
  const g = cenario(['10 anilhas'], { acao: 'orcamento', cliente: {}, itens: [item()] }, rOk());
  g.ctx.conversa.etapa = 'aguardando_automatica';
  ok((await atenderLead(g.ctx)).motivo !== 'etapa', 'quem recebeu a automática e respondeu ainda é atendido pelo vendedor');
});

Deno.test('primeiro contato: pedido completo monta orçamento e dispensa a saudação; lista incompleta fica com a saudação', async () => {
  const c = cenario(['10 anilhas vazadas pintadas de 25kg', '05594733000115'],
    { acao: 'orcamento', cliente: { cpf_cnpj: '05594733000115' }, itens: [item('anilha vazada pintada 25kg', 10)], pergunta: '', endereco: '' }, rOk());
  c.ctx.boasVindasPendente = true;
  c.ctx.envioAutomatico = false;
  const r = await atenderLead(c.ctx);
  ok(r.motivo === 'orcamento_preparado' && r.atuou, 'pedido completo no 1º contato: sem saudação');
  const s = cenario(['oi, quanto custa?'], { acao: 'consulta', cliente: {}, itens: [], pergunta: 'quanto custa?' }, rOk());
  s.ctx.boasVindasPendente = true;
  const r2 = await atenderLead(s.ctx);
  ok(r2.motivo === 'boas_vindas' && s.out.textos.length === 0, 'lista incompleta: a saudação é a única resposta');
});