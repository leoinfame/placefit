// Rodar a partir da raiz do app:  deno test -A --no-check base44/shared/juntarConversas.test.ts
// 16/12/2026: um lead = uma conversa. Banco em memória; nada real é tocado.
import { gruposDuplicados, patchDaJuncao, juntarDuplicadas } from './juntarConversas.ts';

function eq(a: unknown, b: unknown, msg: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`falhou: ${msg} — esperado ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`);
}

Deno.test('mesmo telefone criado duas vezes vira um grupo, fica a mais antiga', () => {
  const g = gruposDuplicados([
    { id: 'b', telefone: '556581233366', contato_lid: '461', created_date: '2026-12-03T13:18:09.315' },
    { id: 'a', telefone: '556581233366', contato_lid: '461', created_date: '2026-12-03T13:18:09.187' },
    { id: 'c', telefone: '553199990000', created_date: '2026-12-01' }
  ]);
  eq(g.map((x) => x.map((c: any) => c.id)), [['a', 'b']], 'grupo a+b');
});

Deno.test('conversa antiga com LID no telefone junta com a do telefone real', () => {
  const g = gruposDuplicados([
    { id: 'real', telefone: '553798148540', contato_lid: '110513971286037', created_date: '2026-10-01' },
    { id: 'lid', telefone: '110513971286037', created_date: '2026-10-21' }
  ]);
  eq(g.map((x) => x.map((c: any) => c.id)), [['real', 'lid']], 'LID vira apelido do telefone');
});

Deno.test('mesmo primeiro nome com telefones diferentes NÃO junta', () => {
  eq(gruposDuplicados([
    { id: '1', nome_contato: 'Gabriel', telefone: '553798759380' },
    { id: '2', nome_contato: 'Gabriel', telefone: '553196217187' }
  ]).length, 0, 'pessoas diferentes');
});

Deno.test('patch: etapa mais avançada, nome, cliente e não lidas', () => {
  const p = patchDaJuncao(
    { id: 'a', etapa: 'novo', nome_contato: 'Não identificado', telefone: '110513971286037', nao_lidas: 1, ultima_interacao: '2026-10-01' },
    [{ id: 'b', etapa: 'negociacao', nome_contato: 'Ana', telefone: '553798148540', contato_lid: '110513971286037', cliente_id: 'cli', nao_lidas: 2, ultima_interacao: '2026-12-01', ultima_mensagem: 'oi' }]
  );
  eq(p.telefone, '553798148540', 'telefone real');
  eq(p.etapa, 'negociacao', 'etapa');
  eq(p.nome_contato, 'Ana', 'nome');
  eq(p.cliente_id, 'cli', 'cliente');
  eq(p.nao_lidas, 3, 'não lidas somadas');
  eq(p.ultima_mensagem, 'oi', 'última mensagem');
});

Deno.test('executa: move mensagens e desativa a cópia; simular não grava', async () => {
  const tabelas: any = {
    CRMConversa: [
      { id: 'a', telefone: '556581233366', etapa: 'atendimento', ativo: true, created_date: '1' },
      { id: 'b', telefone: '556581233366', etapa: 'novo', ativo: true, created_date: '2' }
    ],
    CRMMensagem: [{ id: 'm1', conversa_id: 'b' }, { id: 'm2', conversa_id: 'a' }]
  };
  const ent = (nome: string) => ({
    filter: async (q: any) => tabelas[nome].filter((r: any) => Object.entries(q).every(([k, v]) => r[k] === v)),
    update: async (id: string, p: any) => { Object.assign(tabelas[nome].find((r: any) => r.id === id), p); }
  });
  const db: any = { CRMConversa: ent('CRMConversa'), CRMMensagem: ent('CRMMensagem') };
  await juntarDuplicadas(db, tabelas.CRMConversa, true, 'hoje');
  eq(tabelas.CRMMensagem[0].conversa_id, 'b', 'simular não move');
  const r = await juntarDuplicadas(db, tabelas.CRMConversa, false, 'hoje');
  eq(r[0].movidos, 1, 'uma mensagem movida');
  eq(tabelas.CRMMensagem[0].conversa_id, 'a', 'mensagem foi para a que fica');
  eq(tabelas.CRMConversa[1].ativo, false, 'cópia desativada');
});
