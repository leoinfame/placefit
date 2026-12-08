// Rodar a partir da raiz do app:  deno test -A --no-check base44/shared/leoRegras.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { regrasSemente } from './leoSemente.ts';
import { textoDasRegras, diffRegras, medir, regrasDoPrompt } from './leoRegras.ts';
import { PROMPT_LEO, baseLeo } from './respondedorLeo.ts';
import { PROMPT_GERENTE, baseGerente } from './gerenteRespondedor.ts';
import { PROMPT_PARSER, parserComRegras } from './orcamentoGerente.ts';

const linhas = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean);
const semChefe = (l: string) => !/"chefe"/.test(l);

Deno.test('sem publicação: prompts fixos, idênticos aos de antes', () => {
  assertEquals(baseLeo(null), PROMPT_LEO);
  assertEquals(baseGerente(null), PROMPT_GERENTE);
  assertEquals(parserComRegras(null), PROMPT_PARSER);
  assertEquals(parserComRegras(undefined), PROMPT_PARSER);
});

Deno.test('semente: o prompt montado tem todas as linhas do prompt fixo (chefe vira regra geral)', () => {
  const s = regrasSemente();
  const v = baseLeo(textoDasRegras(s, 'vendedor'));
  for (const l of linhas(PROMPT_LEO).filter(semChefe)) assert(v.includes(l), 'vendedor perdeu: ' + l);
  assert(v.includes('Nunca chame ninguém de "chefe"'));
  assertEquals((v.match(/"chefe"/g) || []).length, 1);
  const g = baseGerente(textoDasRegras(s, 'gerente'));
  for (const l of linhas(PROMPT_GERENTE).filter(semChefe)) assert(g.includes(l), 'gerente perdeu: ' + l);
  assert(g.includes('Nunca chame ninguém de "chefe"'));
  const o = parserComRegras(textoDasRegras(s, 'orcamento'));
  for (const l of linhas(PROMPT_PARSER)) assert(o.includes(l), 'orçamento perdeu: ' + l);
  assertEquals(s.filter((r) => r.escopo === 'orcamento' && r.tipo === 'instrucao').length, 6);
});

Deno.test('travas e regras desligadas nunca entram no prompt; geral não entra no orçamento', () => {
  const s = regrasSemente();
  const tudo = ['vendedor', 'gerente', 'orcamento'].map((a) => textoDasRegras(s, a as any)).join('\n');
  for (const t of s.filter((r) => r.tipo === 'trava')) assert(!tudo.includes(t.texto), 'trava no prompt');
  assert(!regrasDoPrompt(s, 'orcamento').some((r) => r.escopo === 'geral'));
  const off = s.map((r) => (r.chave === 'vendedor-catalogo' ? { ...r, ativa: false } : r));
  assert(!textoDasRegras(off, 'vendedor')!.includes('CATÁLOGO\n'));
});

Deno.test('diff e medidas', () => {
  const s = regrasSemente();
  const pub = s.map((r) => ({ ...r }));
  const ras = s.map((r) => (r.chave === 'geral-chefe' ? { ...r, texto: r.texto + ' Nem "amigo".' } : r.chave === 'vendedor-audio' ? { ...r, ativa: false } : r));
  ras.push({ chave: 'nova', escopo: 'vendedor', texto: 'Nova regra', ativa: true, tipo: 'instrucao', ordem: 99 });
  const d = diffRegras(pub, ras).join('\n');
  assert(d.includes('Texto alterado') && d.includes('Desligada') && d.includes('+ Nova'), d);
  assertEquals(diffRegras(pub, pub), []);
  assert(diffRegras(null, s)[0].startsWith('Primeira publicação'));
  const m = medir(s);
  assert(m.ativas >= 18 && m.ativas <= 40, String(m.ativas));
  assertEquals(m.avisos, []);
});
