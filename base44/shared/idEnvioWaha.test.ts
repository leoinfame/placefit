import { idDoEnvioWaha, idsParaDedup } from './protecaoReentrega.ts';
const eq = (a: unknown, b: unknown, m: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(m + ': ' + JSON.stringify(a)); };
Deno.test('id do envio: NOWEB devolve key.id; WEBJS devolve id._serialized', () => {
  eq(idDoEnvioWaha({ key: { id: '3EB001F9B4F2C7E204372D', remoteJid: '554891659469@s.whatsapp.net', fromMe: true } }), '3EB001F9B4F2C7E204372D', 'noweb');
  eq(idDoEnvioWaha({ id: { _serialized: 'true_55@c.us_ABCDEF123456' } }), 'true_55@c.us_ABCDEF123456', 'webjs');
  eq(idDoEnvioWaha({ id: 'true_55@c.us_ABCDEF123456' }), 'true_55@c.us_ABCDEF123456', 'string');
  eq(idDoEnvioWaha(null), '', 'vazio');
});
Deno.test('dedup acha o eco pelo id curto', () => {
  eq(idsParaDedup('true_554891659469@c.us_3EB001F9B4F2C7E204372D'), ['true_554891659469@c.us_3EB001F9B4F2C7E204372D', '3EB001F9B4F2C7E204372D'], 'completo + curto');
  eq(idsParaDedup('3EB001F9B4F2C7E204372D'), ['3EB001F9B4F2C7E204372D'], 'só curto');
  eq(idsParaDedup(''), [], 'vazio');
});
