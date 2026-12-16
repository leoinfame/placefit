// Rodar a partir da raiz do app:  deno test -A base44/shared/numeroOrcamento.test.ts
import { assertEquals, assert } from 'jsr:@std/assert@1';
import { formatarTelefoneOrcamento, numeroOrcamento, proximoNumeroOrcamento } from './numeroOrcamento.js';
import { pedidoDePdf } from './orcamentoGerente.ts';

Deno.test('telefone formatado', () => {
  assertEquals(formatarTelefoneOrcamento('5491140481277'), '+54 9 11 4048-1277');
  assertEquals(formatarTelefoneOrcamento('5537988887777'), '+55 37 98888-7777');
  assertEquals(formatarTelefoneOrcamento('(37) 98888-7777'), '+55 37 98888-7777');
  assertEquals(formatarTelefoneOrcamento('553732221111'), '+55 37 3222-1111');
  assertEquals(formatarTelefoneOrcamento(''), '');
});

Deno.test('nome do orçamento: exemplo do Sr. Leo e repetição', () => {
  assertEquals(numeroOrcamento('Ricardo Fornasieri', '5491140481277'), 'ORC- Ricardo Fornasieri - +54 9 11 4048-1277');
  const base = 'ORC- Ricardo Fornasieri - +54 9 11 4048-1277';
  assertEquals(numeroOrcamento('Ricardo Fornasieri', '5491140481277', [base]), base + ' (2)');
  assertEquals(numeroOrcamento('Ricardo Fornasieri', '5491140481277', [base, base + ' (2)']), base + ' (3)');
  assertEquals(numeroOrcamento('Academia Forte', ''), 'ORC- Academia Forte');
  assert(/^ORC-\d+$/.test(numeroOrcamento('', '')));
});

Deno.test('proximoNumeroOrcamento lê os já usados pelo cliente', async () => {
  const entities = { Pedido: { filter: async () => [{ numero_pedido: 'ORC- Ana - +55 37 98888-7777' }] } };
  assertEquals(await proximoNumeroOrcamento(entities, 't', { id: 'c1', nome: 'Ana', telefone: '37988887777' }), 'ORC- Ana - +55 37 98888-7777 (2)');
});

Deno.test('pedido de PDF pelo nome novo', () => {
  const r = pedidoDePdf('manda o pdf do ORC- Ricardo Fornasieri - +54 9 11 4048-1277');
  assert(r.pediu);
  assertEquals(r.numero, 'ORC- Ricardo Fornasieri - +54 9 11 4048-1277');
  assertEquals(pedidoDePdf('pdf do ORC-1795547374844').numero, 'ORC-1795547374844');
});
