// Rodar a partir da raiz do app:  deno test -A --no-check base44/shared/leoSimulacao.test.ts
// A simulação nunca escreve no banco real: aqui qualquer escrita real derruba o teste.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { simularRodada } from './leoSimulacao.ts';
import { regrasSemente } from './leoSemente.ts';

type Rec = Record<string, any>;
const TENANT = 't1';
function criarBase(respostasIA: any[]) {
  const tabelas: Record<string, Rec[]> = {
    Cliente: [], ClienteFiscal: [], Pedido: [], CRMConversa: [], CRMMensagem: [], CRMAlerta: [], CRMEtapa: [],
    TabelaFrete: [{ id: 'f1', estado: 'MG', valor_minimo: 450, peso_limite: 500, preco_kg_capital: 1.2, preco_kg_interior: 1.3, ativo: true }],
    ProductTemplate: [{ id: 'pt1', nome: 'Anilha Sport Pintado 10kg', cod: 'ASP10', peso_kg: 10, und: 'peça', ativo: true }],
    SupplierProduct: [{ id: 'sp1', supplier_id: TENANT, product_id: 'pt1', preco: 95, margem: 0, disponivel: true, preco_fabricante: 1 }]
  };
  const escritasReais: string[] = [];
  const casa = (r: Rec, q: Rec) => Object.entries(q || {}).every(([k, v]) =>
    v && typeof v === 'object' && '$in' in v ? (v as any).$in.includes(r[k]) : (v && typeof v === 'object') || r[k] === v);
  const entidade = (nome: string) => ({
    filter: async (q: Rec, _s?: string, limite = 50, skip = 0) => (tabelas[nome] || []).filter((r) => casa(r, q)).slice(skip, skip + limite),
    list: async () => tabelas[nome] || [],
    get: async (id: string) => (tabelas[nome] || []).find((r) => r.id === id),
    create: async () => { escritasReais.push('create ' + nome); throw new Error('ESCRITA REAL em ' + nome); },
    update: async () => { escritasReais.push('update ' + nome); throw new Error('ESCRITA REAL em ' + nome); },
    delete: async () => { escritasReais.push('delete ' + nome); throw new Error('ESCRITA REAL em ' + nome); }
  });
  const fila = [...respostasIA];
  const prompts: string[] = [];
  const base44 = {
    asServiceRole: {
      entities: new Proxy({}, { get: (_t, nome: string) => entidade(nome) }),
      integrations: { Core: { InvokeLLM: async (a: any) => { prompts.push(a.prompt); return fila.shift(); } } }
    }
  };
  return { base44, tabelas, escritasReais, prompts };
}

globalThis.fetch = (async () => new Response('{}', { status: 404 })) as any;

Deno.test('cliente: "oi" sem nome pede o nome; rascunho entra no prompt; nada gravado', async () => {
  const regras = regrasSemente();
  regras.push({ chave: 'teste', escopo: 'vendedor', texto: '- REGRA DE RASCUNHO X', ativa: true, tipo: 'instrucao', ordem: 999 });
  const { base44, escritasReais, prompts } = criarBase([
    { resposta: 'Fala aí! Aqui é o Léo, do PlaceFit. Qual teu nome?', pendencia: '', nome_cliente: '', dados_cliente: {} },
    { regras: [{ numero: 3, como: 'pede o nome' }] }
  ]);
  const r: any = await simularRodada(base44, { modo: 'cliente', mensagens: [{ de: 'pessoa', texto: 'oi' }], estado: {}, regras, tenantId: TENANT, ownerPhone: '5537000000000' });
  assertEquals(r.resposta, 'Fala aí! Aqui é o Léo, do PlaceFit. Qual teu nome?');
  assert(prompts[0].includes('REGRA DE RASCUNHO X'));
  assert(!prompts[0].includes('preco_fabricante nunca vai'), 'trava não entra no prompt');
  assertEquals(r.pesaram.length, 1);
  assertEquals(escritasReais, []);
});

Deno.test('cliente: nome dito vira "criaria Cliente" só na simulação', async () => {
  const { base44, escritasReais } = criarBase([
    { resposta: 'Show, Carlos!', pendencia: 'preço do item X', nome_cliente: 'Carlos', dados_cliente: { cidade: 'Betim', estado: 'MG' } },
    { regras: [] }
  ]);
  const r: any = await simularRodada(base44, { modo: 'cliente', mensagens: [{ de: 'pessoa', texto: 'oi' }, { de: 'leo', texto: 'Qual teu nome?' }, { de: 'pessoa', texto: 'Carlos, de Betim' }], estado: {}, regras: regrasSemente(), tenantId: TENANT, ownerPhone: '5537000000000' });
  assert(r.efeitos.some((e: string) => e.includes('criaria Cliente "Carlos"')), r.efeitos.join('|'));
  assert(r.efeitos.some((e: string) => e.includes('pendência')));
  assertEquals(r.estado.cliente.cidade, 'Betim');
  assertEquals(escritasReais, []);
});

Deno.test('mensagem vazia: trava de código, sem IA', async () => {
  const { base44, prompts } = criarBase([]);
  const r: any = await simularRodada(base44, { modo: 'cliente', mensagens: [{ de: 'pessoa', texto: '' }], estado: {}, regras: regrasSemente(), tenantId: TENANT, ownerPhone: '1' });
  assertEquals(r.resposta, '');
  assert(r.silencio.includes('Trava'));
  assertEquals(prompts.length, 0);
});

Deno.test('gerente: orçamento completo é montado e "gravado" só na memória da simulação', async () => {
  const pedido = {
    acao: 'orcamento', cliente: { cpf_cnpj: '', nome: 'Academia Teste', cidade: 'Betim', estado: 'MG', telefone: '', cep: '' }, cep_entrega: '',
    itens: [{ descricao: 'anilha sport pintado 10kg', quantidade: 4, quantidade_informada: true, unidade_pedida: '', tipo: 'anilha', pesos_kg: [], por_par: false, composicao: [], comprimento_m: 0, capacidade_kg: 0, capacidade_pares: 0, capacidade_barras: 0, armazena: [], requisitos: [], preferencias: [] }],
    frete_informado: -1
  };
  const { base44, escritasReais, prompts } = criarBase([pedido, { regras: [] }]);
  const regras = regrasSemente().map((r) => (r.chave === 'orcamento-fonte-unica' ? { ...r, texto: '- REGRA ORC RASCUNHO' } : r));
  const r: any = await simularRodada(base44, { modo: 'gerente', mensagens: [{ de: 'pessoa', texto: 'orçamento pra Academia Teste de Betim/MG, 4 anilhas sport pintado 10kg' }], estado: {}, regras, tenantId: TENANT, ownerPhone: '5537000000000' });
  assertEquals(escritasReais, []);
  assert(prompts[0].includes('REGRA ORC RASCUNHO'));
  assertEquals(r.caminho, 'orcamento');
  if (Deno.env.get('MOSTRAR')) console.log(r.resposta, r.efeitos);
  assert(/SIMULAÇÃO/.test(r.resposta + r.efeitos.join(' ')), r.resposta);
  assert(!/base44/i.test(r.resposta));
});
