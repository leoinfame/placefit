// Rodar a partir da raiz do app:  deno test -A --no-check base44/shared/assistenteRevendedor.test.ts
// 22/12/2026 — assistente do CRM para o revendedor verificado (WhatsApp 7206).
// Dados fictícios, banco em memória, IA/PDF simulados: nada toca o banco real, o WAHA ou créditos.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { empresaDoRevendedor, conversaDoAssistente, montarConversaTexto, atenderAssistenteRevendedor } from './assistenteRevendedor.ts';

const TEL = '5531972070371';
const CHAVE = '3172070371';
const A = 'empA';
const B = 'empB';
type Rec = Record<string, any>;

globalThis.fetch = (async () => new Response('{}', { status: 404 })) as any;

function criarBase(seed: Record<string, Rec[]> = {}, respostasIA: Rec[] = []) {
  const tabelas: Record<string, Rec[]> = {
    VinculoGerenteWhatsApp: [], User: [], CRMEquipe: [], CRMConversa: [], CRMMensagem: [], CRMAlerta: [],
    Cliente: [], ClienteFiscal: [], Pedido: [], TabelaFrete: [], ProductTemplate: [], SupplierProduct: [],
    ...seed
  };
  let n = 0;
  const casa = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) =>
    v && typeof v === 'object' && '$in' in v ? (v as any).$in.includes(r[k]) : (r[k] ?? '') === v);
  const entidade = (nome: string) => ({
    filter: async (q: Rec, sort?: string, limite = 50, skip = 0) => {
      let rows = tabelas[nome].filter((r) => casa(r, q));
      if (sort) {
        const d = sort.startsWith('-'); const f = sort.replace('-', '');
        rows = [...rows].sort((a, b) => (String(a[f] ?? '') < String(b[f] ?? '') ? -1 : 1) * (d ? -1 : 1));
      }
      return rows.slice(skip, skip + limite).map((r) => ({ ...r }));
    },
    create: async (d: Rec) => { const r = { id: nome + (++n), created_date: new Date().toISOString(), ...d }; tabelas[nome].push(r); return { ...r }; },
    update: async (id: string, d: Rec) => { const r = tabelas[nome].find((x) => x.id === id); if (r) Object.assign(r, d); return r ? { ...r } : null; },
    get: async (id: string) => { const r = tabelas[nome].find((x) => x.id === id); if (!r) throw new Error('não encontrado: ' + nome + ' ' + id); return { ...r }; }
  });
  const fila = [...respostasIA];
  const base44: any = {
    asServiceRole: {
      entities: new Proxy({}, { get: (_t, nome: string) => entidade(nome) }),
      integrations: { Core: { InvokeLLM: async () => fila.shift() } }
    }
  };
  return { base44, tabelas, fila };
}

const USERS = [
  { id: A, empresa: 'Revenda A', full_name: 'Dono A', tipo_usuario: 'revendedor' },
  { id: B, empresa: 'Revenda B', full_name: 'Dono B', tipo_usuario: 'revendedor' },
  { id: 'fab', empresa: 'Fábrica X', full_name: 'Fab', tipo_usuario: 'fabricante' }
];

// ── empresa só pelo vínculo verificado ────────────────────────────────────────
Deno.test('empresaDoRevendedor: só vínculo verificado abre a empresa; ambíguo, não-revenda ou sem vínculo → humano', async () => {
  let base = criarBase({ User: USERS });
  assertEquals(await empresaDoRevendedor(base.base44, TEL), { ok: false, motivo: 'sem_vinculo' });

  // vínculo NÃO verificado não abre nada
  base = criarBase({ User: USERS, VinculoGerenteWhatsApp: [{ id: 'v0', user_id: A, chave_telefone: CHAVE, verificado: false }] });
  assertEquals((await empresaDoRevendedor(base.base44, TEL)).ok, false);

  // vínculo verificado → a própria empresa
  base = criarBase({ User: USERS, VinculoGerenteWhatsApp: [{ id: 'v1', user_id: A, chave_telefone: CHAVE, verificado: true }] });
  const ok: any = await empresaDoRevendedor(base.base44, TEL);
  assert(ok.ok);
  assertEquals([ok.tenant, ok.empresa], [A, 'Revenda A']);

  // vínculo verificado + equipe ativa em outra empresa → ambíguo (vai para humano)
  base = criarBase({
    User: USERS,
    VinculoGerenteWhatsApp: [{ id: 'v1', user_id: A, chave_telefone: CHAVE, verificado: true }],
    CRMEquipe: [{ id: 'e1', user_id: A, owner_id: B, ativo: true }]
  });
  const amb: any = await empresaDoRevendedor(base.base44, TEL);
  assert(!amb.ok && amb.motivo === 'ambigua' && amb.opcoes.length === 2, JSON.stringify(amb));

  // conta que não é revenda (fabricante) sem equipe → sem empresa
  base = criarBase({ User: USERS, VinculoGerenteWhatsApp: [{ id: 'v2', user_id: 'fab', chave_telefone: CHAVE, verificado: true }] });
  const fab: any = await empresaDoRevendedor(base.base44, TEL);
  assert(!fab.ok && fab.motivo === 'sem_empresa');

  // conta desativada não abre
  base = criarBase({
    User: [{ ...USERS[0], disabled: true }, ...USERS.slice(1)],
    VinculoGerenteWhatsApp: [{ id: 'v1', user_id: A, chave_telefone: CHAVE, verificado: true }]
  });
  const off: any = await empresaDoRevendedor(base.base44, TEL);
  assert(!off.ok && off.motivo === 'sem_empresa');
});

Deno.test('conversaDoAssistente: fica na conta da empresa, fora do funil e isolada entre empresas', async () => {
  const base = criarBase();
  const db = base.base44.asServiceRole.entities;
  const cA = await conversaDoAssistente(db, A, TEL, 'Carlos', '2026-12-22T10:00:00Z');
  assertEquals([cA.owner_id, cA.origem, cA.ativo, cA.telefone], [A, 'assistente', false, TEL]);
  const cA2 = await conversaDoAssistente(db, A, TEL, 'Carlos', '2026-12-22T10:05:00Z');
  assertEquals(cA2.id, cA.id);
  const cB = await conversaDoAssistente(db, B, TEL, 'Carlos', '2026-12-22T10:00:00Z');
  assert(cB.id !== cA.id && cB.owner_id === B);
  assertEquals(base.tabelas.CRMConversa.length, 2);
});

Deno.test('montarConversaTexto: mais antiga primeiro, revendedor como "Dono:"', () => {
  const t = montarConversaTexto([
    { direcao: 'enviada', conteudo: 'Confira o orçamento' },
    { direcao: 'recebida', conteudo: '10 anilhas 10kg' }
  ]);
  assertEquals(t, 'Dono: 10 anilhas 10kg\nGerente: Confira o orçamento');
});

// ── orçamento pelo mesmo motor do modo gerente, com "grava" antes de salvar ────
const pedidoBase = (qtd: number, descricao = 'anilha vazada injetada olimpica 10 kg', unidade = '', extra: Rec = {}): Rec => ({
  acao: 'orcamento',
  cliente: { cpf_cnpj: '51969252000164', nome: '', email: '', endereco: '', cidade: '', estado: '', telefone: '', cep: '' },
  cep_entrega: '',
  itens: [{
    descricao, quantidade: qtd, quantidade_informada: true, unidade_pedida: unidade,
    tipo: 'anilha', pesos_kg: [], por_par: false, composicao: [], comprimento_m: 0, capacidade_kg: 0,
    capacidade_pares: 0, capacidade_barras: 0, armazena: [], requisitos: [], preferencias: [], ...extra
  }],
  frete_informado: -1
});

function baseOrcamento(respostas: Rec[] = []) {
  return criarBase({
    User: USERS,
    VinculoGerenteWhatsApp: [{ id: 'v1', user_id: A, chave_telefone: CHAVE, verificado: true }],
    Cliente: [{ id: 'cliA', fornecedor_id: A, nome: 'Clínica A', cpf_cnpj: '51969252000164', endereco: 'Rua X, 1', cidade: 'Belo Horizonte', estado: 'MG', cep: '30710-290', telefone: '5531988887777', ativo: true }],
    TabelaFrete: [{ id: 'f1', estado: 'MG', valor_minimo: 100, peso_limite: 500, preco_kg_capital: 1.2, preco_kg_interior: 1.3, ativo: true }],
    ProductTemplate: [
      { id: 'pt1', nome: 'Anilha Vazada Injetada Olímpica 10kg', cod: 'ANI-10', categoria: 'Anilhas', peso_kg: 10, und: 'peça', ativo: true },
      { id: 'pt3', nome: 'Kettlebell Emborrachado 16kg', cod: 'KB-16', categoria: 'Kettlebells', peso_kg: 16, und: 'peça', ativo: true }
    ],
    SupplierProduct: [
      { id: 'sp1', supplier_id: A, product_id: 'pt1', preco: 50, margem: 0, disponivel: true },
      { id: 'sp3', supplier_id: B, product_id: 'pt3', preco: 300, margem: 0, disponivel: true }
    ]
  }, respostas);
}

async function cenarioReal(respostas: Rec[]) {
  const base = baseOrcamento(respostas);
  const db = base.base44.asServiceRole.entities;
  const env = { textos: [] as string[], pdfs: [] as { nome: string; legenda: string }[] };
  const ctx: any = {
    db, base44: base.base44, tenant: A, empresa: 'Revenda A', conversa: null, telefone: TEL, texto: '',
    enviarTexto: async (t: string) => { env.textos.push(t); return { ok: true, id: 'out' + env.textos.length, error: '' }; },
    enviarPdf: async (_b: Uint8Array, nome: string, legenda: string) => { env.pdfs.push({ nome, legenda }); return { ok: true, id: 'pdf' + env.pdfs.length, error: '' }; },
    pdfCfg: { url: 'x', user: 'u', pass: 'p' },
    deps: {
      pdf: async (id: string) => {
        const p = base.tabelas.Pedido.find((x) => x.id === id);
        if (!p) throw new Error('sem pedido');
        return { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]), numero: p.numero_pedido };
      }
    }
  };
  ctx.conversa = await conversaDoAssistente(db, A, TEL, 'Carlos', '2026-12-22T10:00:00Z');
  const msg = async (texto: string) => {
    await db.CRMMensagem.create({ owner_id: A, conversa_id: ctx.conversa.id, telefone: TEL, direcao: 'recebida', tipo: 'texto', conteudo: texto, status: 'recebida', origem: 'waha' });
    ctx.conversa = await conversaDoAssistente(db, A, TEL, 'Carlos', new Date().toISOString());
    ctx.texto = texto;
    return await atenderAssistenteRevendedor(ctx);
  };
  return { base, db, env, ctx, msg };
}

Deno.test('revendedor: prévia sem salvar → "grava" salva UM orçamento e manda o PDF só a ele → correção atualiza o mesmo', async () => {
  const { base, env, ctx, msg } = await cenarioReal([pedidoBase(10), pedidoBase(12)]);
  const T = base.tabelas;

  // 1) pedido: mostra a prévia e espera o "grava" — nada gravado, nada de PDF
  let r = await msg('Faz um orçamento pro CNPJ 51969252000164: 10 anilhas vazadas injetadas olímpicas de 10 kg, entrega em Belo Horizonte/MG');
  assertEquals(r.motivo, 'orcamento');
  assertEquals(T.Pedido.length, 0);
  assert(env.textos[0].includes('Confira o orçamento antes de gravar'), env.textos[0]);
  assert(env.textos[0].includes('Total: R$ 600,00'), env.textos[0]);
  assertEquals(env.pdfs.length, 0);

  // 2) "grava": salva uma vez, PDF só para o revendedor (legenda "só pra você")
  r = await msg('grava');
  assertEquals(r.motivo, 'orcamento_gravado');
  assertEquals(T.Pedido.length, 1);
  const p1 = T.Pedido[0];
  assertEquals([p1.tipo, p1.status, p1.cliente_id, p1.subtotal, p1.frete, p1.total], ['orcamento', 'pendente', 'cliA', 500, 100, 600]);
  assertEquals(p1.itens[0].quantidade, 10);
  assertEquals(p1.itens[0].preco_unitario, 50);
  assertEquals(env.pdfs.length, 1);
  assert(env.pdfs[0].legenda.endsWith('(só pra você; nada foi enviado ao cliente)'), env.pdfs[0].legenda);
  // o cadastro do cliente não é sobrescrito pelo telefone do revendedor
  assertEquals(T.Cliente.find((c) => c.id === 'cliA')!.telefone, '5531988887777');
  // a conversa do assistente não anda no funil (fora do funil)
  assertEquals(T.CRMConversa.find((c) => c.id === ctx.conversa.id)!.etapa, 'novo');

  // 3) "grava" de novo: não cria um segundo orçamento
  r = await msg('grava');
  assert(env.textos[env.textos.length - 1].includes('já está gravado'), env.textos[env.textos.length - 1]);
  assertEquals(T.Pedido.length, 1);

  // 4) correção: mostra a versão revisada, ainda sem gravar
  r = await msg('troca para 12 anilhas');
  assertEquals(r.motivo, 'orcamento');
  assert(env.textos[env.textos.length - 1].includes('ainda não gravada'), env.textos[env.textos.length - 1]);
  assertEquals(T.Pedido.length, 1);
  assertEquals(T.Pedido[0].itens[0].quantidade, 10);
  assertEquals(T.Pedido[0].total, 600);

  // 5) "grava" a correção: atualiza o MESMO orçamento e manda o PDF de novo
  r = await msg('grava');
  assertEquals(r.motivo, 'orcamento_gravado');
  assertEquals(T.Pedido.length, 1);
  assertEquals(T.Pedido[0].id, p1.id);
  assertEquals(T.Pedido[0].itens[0].quantidade, 12);
  assertEquals([T.Pedido[0].subtotal, T.Pedido[0].total], [600, 700]);
  assertEquals(env.pdfs.length, 2);
  assertEquals(env.pdfs[1].legenda.split(' ')[0], 'ORC-');
});

Deno.test('revendedor: par vira unidade na conta (3 pares = 6) e o aviso aparece antes de gravar', async () => {
  const { base, env, msg } = await cenarioReal([pedidoBase(3, 'anilha vazada injetada olimpica 10 kg', 'par')]);
  let r = await msg('Me manda um orçamento: 3 pares de anilhas vazadas injetadas olímpicas de 10 kg pro CNPJ 51969252000164');
  assertEquals(r.motivo, 'orcamento');
  assert(env.textos[0].includes('3 par(es) = 6 unidades'), env.textos[0]);
  assert(env.textos[0].includes('Total: R$ 400,00'), env.textos[0]);
  r = await msg('grava');
  assertEquals(r.motivo, 'orcamento_gravado');
  const p = base.tabelas.Pedido[0];
  assertEquals([p.itens[0].quantidade, p.itens[0].subtotal], [6, 300]);
});

Deno.test('revendedor: falha no PDF não cria outro orçamento e avisa a etapa', async () => {
  const { base, env, ctx, msg } = await cenarioReal([pedidoBase(10)]);
  await msg('Faz um orçamento pro CNPJ 51969252000164: 10 anilhas vazadas injetadas olímpicas de 10 kg');
  ctx.deps.pdf = async () => { throw new Error('pdf fora do ar'); };
  const r = await msg('grava');
  assertEquals(r.motivo, 'orcamento_pdf_falhou');
  assertEquals(base.tabelas.Pedido.length, 1);
  assert(env.textos.some((t) => /Não consegui gerar o PDF agora/.test(t)), env.textos.join('\n---\n'));
});

Deno.test('revendedor: consulta é somente leitura (não grava orçamento nem mexe em Pedido)', async () => {
  const { base, env, ctx } = await cenarioReal([]);
  ctx.texto = 'quantos orçamentos em aberto?';
  ctx.deps.consultar = async (prompt: string) => { assert(prompt.includes('RESUMO DO CRM')); return 'Você tem 0 orçamentos em aberto.'; };
  const r = await atenderAssistenteRevendedor(ctx);
  assertEquals(r.motivo, 'consulta');
  assertEquals(env.textos[env.textos.length - 1], 'Você tem 0 orçamentos em aberto.');
  assertEquals(base.tabelas.Pedido.length, 0);
  assertEquals(base.tabelas.CRMAlerta.length, 0);
});

Deno.test('isolamento: orçamento da empresa A não enxerga cliente nem catálogo da empresa B', async () => {
  const { base, env, msg } = await cenarioReal([{ ...pedidoBase(2, 'kettlebell emborrachado 16 kg'), cliente: { ...pedidoBase(2).cliente, cpf_cnpj: '11222333000181' } }]);
  // cliente que só existe na empresa B
  base.tabelas.Cliente.push({ id: 'cliB', fornecedor_id: B, nome: 'Cliente da B', cpf_cnpj: '11222333000181', endereco: 'Rua Y, 2', cidade: 'Rio de Janeiro', estado: 'RJ', cep: '20000-000', telefone: '5521999998888', ativo: true });
  const r = await msg('Orçamento pro CNPJ 11222333000181: 2 kettlebells emborrachados de 16 kg');
  assert(r.motivo !== 'orcamento_gravado', r.motivo);
  assertEquals(base.tabelas.Pedido.length, 0);
  // nenhum cadastro criado/usado da outra empresa, e o item que só existe na B não foi cotado
  assertEquals(base.tabelas.Cliente.filter((c) => c.fornecedor_id === B).length, 1);
  assert(!env.textos[env.textos.length - 1].includes('KB-16'), env.textos[env.textos.length - 1]);
  assert(!/Total: R\$/.test(env.textos[env.textos.length - 1]), env.textos[env.textos.length - 1]);
});