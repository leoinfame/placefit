// deno test -A --no-check base44/shared/autoatendimento.test.ts   (offline: nada é enviado)
// 22/12/2026 (autoatendimento): cadastro por CEP/CNPJ em Meus Clientes, etapa
// "Aguardando resposta à automática" no funil e nenhuma frase "recebi/estou conferindo".
import { atualizarCadastroDoContato } from './cadastroWhatsapp.ts';
import { marcarAguardandoAutomatica, respostaDoCliente, avancarPara, ETAPA_AGUARDANDO_AUTOMATICA } from './funilAutomatico.ts';
import { MSG_PEDIR_DADOS, MSG_PEDIR_LISTA, MSG_PEDIR_CEP, MSG_PEDIR_NOME } from './vendedorLead.ts';
import { mascararDocumentosNoTexto, cnpjValido } from './documentoCliente.ts';

function ok(c: boolean, m: string) { if (!c) throw new Error('falhou: ' + m); }

function banco(seed: Record<string, any[]>) {
  const t: Record<string, any[]> = {};
  let n = 0;
  const db: any = {};
  for (const e of ['Cliente', 'CRMConversa']) {
    t[e] = (seed[e] || []).map((r) => ({ ...r }));
    db[e] = {
      async filter(q: any, _sort?: string, lim = 1000, skip = 0) {
        return t[e].filter((r) => Object.entries(q).every(([k, v]) => (r[k] ?? '') === v)).slice(skip, skip + lim).map((r) => ({ ...r }));
      },
      async create(dd: any) { const r = { id: e + ++n, ...dd }; t[e].push(r); return { ...r }; },
      async update(id: string, p: any) { Object.assign(t[e].find((r) => r.id === id) || {}, p); }
    };
  }
  return { db, t };
}

const CNPJ = '05594733000115';
const OUTRO_CNPJ = '11222333000181';
const cnpjPublico = async () => ({ razao_social: 'MIC TRANSPORTES LTDA', nome_fantasia: '', endereco: 'Rua A, 10 - Centro', numero_ausente: false, cidade: 'Belo Horizonte', estado: 'MG', cep: '30110-000', telefone: '' });
const cepPublico = (cidade = 'Belo Horizonte', estado = 'MG') => async () => ({ cidade, estado, cep: '30110-000' });

Deno.test('CNPJ válido cria o cliente em Meus Clientes e liga a conversa', async () => {
  ok(cnpjValido(CNPJ) && cnpjValido(OUTRO_CNPJ), 'CNPJs de teste válidos');
  const { db, t } = banco({ CRMConversa: [{ id: 'c1', owner_id: 'u1' }], Cliente: [] });
  const r = await atualizarCadastroDoContato(db, { ownerId: 'u1', conversa: t.CRMConversa[0], telefone: '5531972070371', texto: 'meu cnpj 05.594.733/0001-15', consultarCnpj: cnpjPublico, consultarCep: cepPublico() });
  ok(r.criou && t.Cliente.length === 1, 'criou um cliente');
  ok(t.Cliente[0].cpf_cnpj === CNPJ && t.Cliente[0].cidade === 'Belo Horizonte' && t.Cliente[0].estado === 'MG', 'dados do CNPJ no cadastro');
  ok(t.Cliente[0].nome === 'MIC TRANSPORTES LTDA' && t.CRMConversa[0].cliente_id === r.clienteId, 'razão social e conversa ligada');
});

Deno.test('CNPJ com dígito errado: não grava e pergunta só o CNPJ', async () => {
  const { db, t } = banco({ CRMConversa: [{ id: 'c1', owner_id: 'u1' }], Cliente: [] });
  const r = await atualizarCadastroDoContato(db, { ownerId: 'u1', conversa: t.CRMConversa[0], telefone: '5531972070371', texto: 'cnpj 05.594.733/0001-16', consultarCnpj: cnpjPublico, consultarCep: cepPublico() });
  ok(!t.Cliente.length && /CNPJ/.test(r.pedir), 'perguntou o CNPJ');
});

Deno.test('cliente que já tem outro CNPJ não é sobrescrito (vira conflito no painel)', async () => {
  const { db, t } = banco({
    CRMConversa: [{ id: 'c1', owner_id: 'u1', cliente_id: 'cl1' }],
    Cliente: [{ id: 'cl1', fornecedor_id: 'u1', nome: 'Antigo', cpf_cnpj: CNPJ, telefone: '31972070371', ativo: true }]
  });
  const r = await atualizarCadastroDoContato(db, { ownerId: 'u1', conversa: t.CRMConversa[0], telefone: '5531972070371', texto: 'novo cnpj ' + OUTRO_CNPJ, consultarCnpj: cnpjPublico, consultarCep: cepPublico() });
  ok(t.Cliente[0].cpf_cnpj === CNPJ && /não sobrescreveu/.test(r.conflito), 'documento preservado');
  ok(!r.conflito.includes(CNPJ) && !r.conflito.includes(OUTRO_CNPJ), 'conflito sem documento completo');
});

Deno.test('CEP de pessoa física cria/atualiza o cadastro com cidade e UF', async () => {
  const { db, t } = banco({ CRMConversa: [{ id: 'c1', owner_id: 'u1', nome_contato: 'Maria Souza' }], Cliente: [] });
  const r = await atualizarCadastroDoContato(db, { ownerId: 'u1', conversa: t.CRMConversa[0], telefone: '5531999998888', texto: 'cep 30110-000', consultarCep: cepPublico() });
  ok(r.criou && t.Cliente[0].cidade === 'Belo Horizonte' && t.Cliente[0].estado === 'MG' && t.Cliente[0].cep === '30110-000', 'cadastro com CEP');
  ok(t.Cliente[0].nome === 'Maria Souza' && t.CRMConversa[0].cliente_id === r.clienteId, 'nome do contato e conversa ligada');
});

Deno.test('CEP de entrega de empresa (CNPJ) não sobrescreve o endereço fiscal', async () => {
  const { db, t } = banco({
    CRMConversa: [{ id: 'c1', owner_id: 'u1', cliente_id: 'cl1' }],
    Cliente: [{ id: 'cl1', fornecedor_id: 'u1', nome: 'MIC', cpf_cnpj: CNPJ, endereco: 'Rua A, 10', cidade: 'Belo Horizonte', estado: 'MG', cep: '30110-000', ativo: true }]
  });
  const r = await atualizarCadastroDoContato(db, { ownerId: 'u1', conversa: t.CRMConversa[0], telefone: '5531972070371', texto: 'entrega no cep 22041-001', consultarCnpj: cnpjPublico, consultarCep: cepPublico('Rio de Janeiro', 'RJ') });
  ok(t.Cliente[0].estado === 'MG' && t.Cliente[0].cidade === 'Belo Horizonte', 'endereço fiscal preservado');
  ok(r.cepEntrega === '22041-001' && String(t.CRMConversa[0].observacoes || '').includes('CEP de entrega'), 'CEP de entrega anotado na conversa');
});

Deno.test('funil: só recebe "Aguardando resposta à automática" quem recebeu a automática e não respondeu', async () => {
  const upd: any[] = [];
  const entities = { CRMConversa: { async update(_id: string, p: any) { upd.push(p); } } };
  const conv: any = { id: 'c1', etapa: 'novo' };
  ok(await marcarAguardandoAutomatica(entities, conv, { enviado: false }) === false && conv.etapa === 'novo', 'envio com falha não muda a etapa');
  ok(await marcarAguardandoAutomatica(entities, conv, { enviado: true }) === true && conv.etapa === ETAPA_AGUARDANDO_AUTOMATICA, 'marcou a etapa');
  ok(await marcarAguardandoAutomatica(entities, { id: 'c2', etapa: 'atendimento' }, { enviado: true }) === false, 'só sai de Novo contato');
  ok(await respostaDoCliente(entities, conv, { util: true }) === true && conv.etapa === 'novo', 'cliente respondeu → volta para Novo contato');
  ok(avancarPara('aguardando_automatica', 'atendimento') === 'atendimento', 'a etapa nova fica antes de Novo contato');
  ok(avancarPara('novo', 'aguardando_automatica') === '', 'nunca volta para a etapa nova');
  ok(await respostaDoCliente(entities, { id: 'c3', etapa: 'aguardando_automatica' }, { util: false }) === false, 'mídia/reacao não conta como resposta');
});

Deno.test('funil: saudação não puxa de volta a etapa que o vendedor já avançou', async () => {
  const upd: any[] = [];
  // banco diz "orcamento"; o webhook ainda tem a cópia antiga ("novo")
  const entities = { CRMConversa: { async get(_id: string) { return { id: 'c1', etapa: 'orcamento' }; }, async update(_id: string, p: any) { upd.push(p); } } };
  ok(await marcarAguardandoAutomatica(entities, { id: 'c1', etapa: 'novo' }, { enviado: true }) === false && upd.length === 0, 'não regrediu a etapa');
});

Deno.test('nenhuma mensagem fixa diz "recebi a lista / estou conferindo / estou analisando"', () => {
  for (const m of [MSG_PEDIR_DADOS, MSG_PEDIR_LISTA, MSG_PEDIR_CEP, MSG_PEDIR_NOME]) ok(!/recebi|conferindo|analisando/i.test(m), m);
});

Deno.test('documento completo nunca aparece em texto de alerta/log', () => {
  const t = mascararDocumentosNoTexto('CNPJ ' + CNPJ + ' e CPF 123.456.789-09');
  ok(!t.includes(CNPJ) && t.includes('05.***.***/****-15'), t);
});