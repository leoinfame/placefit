// Rodar a partir da raiz do app:  deno test -A --no-check base44/shared/fichaProduto.test.ts
import { tipoPorBytes, erroDeMidia, uriPrivada, normalizarConteudo, midiasDe, pendenciasParaLiberar, fichaParaCliente } from './fichaProduto.ts';

function ok(c: boolean, m: string) { if (!c) throw new Error('falhou: ' + m); }
const bytes = (s: string) => Uint8Array.from(s.padEnd(16, '\0'), (c) => c.charCodeAt(0));
const APP = 'app123';
const URI = `private/${APP}/a.jpg`;

Deno.test('tipo real pelos bytes', () => {
  ok(tipoPorBytes(bytes('\xff\xd8\xff\xe0')) === 'image/jpeg', 'jpg');
  ok(tipoPorBytes(bytes('\x89PNG\r\n\x1a\n')) === 'image/png', 'png');
  ok(tipoPorBytes(bytes('RIFF1234WEBP')) === 'image/webp', 'webp');
  ok(tipoPorBytes(bytes('\0\0\0\x20ftypisom')) === 'video/mp4', 'mp4');
  ok(tipoPorBytes(bytes('<svg onload=x>')) === null, 'svg recusado');
  ok(tipoPorBytes(bytes('<!DOCTYPE html>')) === null, 'html recusado');
  ok(tipoPorBytes(bytes('\0\0\0\x20ftypheic')) === null, 'heic recusado');
});

Deno.test('tamanho e uso', () => {
  ok(erroDeMidia('imagem', 'image/png', 1000) === null, 'foto ok');
  ok(!!erroDeMidia('imagem', 'image/png', 6e6), 'foto grande');
  ok(!!erroDeMidia('imagem', 'video/mp4', 1000), 'vídeo como foto');
  ok(!!erroDeMidia('video', 'image/png', 1000), 'foto como vídeo');
  ok(!!erroDeMidia('video', 'video/mp4', 0), 'tamanho desconhecido');
});

Deno.test('só arquivo privado deste app', () => {
  ok(uriPrivada(URI, APP), 'ok');
  ok(!uriPrivada('https://x.com/private/app123/a.jpg', APP), 'externo');
  ok(!uriPrivada('private/outro/a.jpg', APP), 'outro app');
  ok(!uriPrivada(`public/${APP}/a.jpg`, APP), 'público');
  ok(!uriPrivada(`private/${APP}/../b`, APP), 'caminho');
});

Deno.test('normaliza, descarta campo estranho e recusa HTML', () => {
  const r = normalizarConteudo({ titulo: ' T ', custo: 10, blocos: [{ titulo: 'a', texto: 'carga < 50 kg', x: 1 }, {}], fotos: [{ uri: URI, preco: 1 }] }, APP);
  ok(r.erros.length === 0, 'sem erro: ' + r.erros);
  ok(r.conteudo.titulo === 'T' && r.conteudo.blocos.length === 1, 'limpeza');
  ok(!JSON.stringify(r.conteudo).match(/custo|preco/), 'campo interno descartado');
  ok(normalizarConteudo({ blocos: [{ texto: '<script>alert(1)</script>' }] }, APP).erros.length > 0, 'script');
  ok(normalizarConteudo({ titulo: '<iframe src=x>' }, APP).erros.length > 0, 'iframe');
  ok(normalizarConteudo({ especificacoes: [{ nome: 'a', valor: 'b', fonte_url: 'http://x.com' }] }, APP).erros.length > 0, 'http');
  ok(normalizarConteudo({ fotos: Array(11).fill({ uri: URI }) }, APP).erros.length > 0, 'limite de fotos');
});

Deno.test('mídias e pendências', () => {
  const c = { fotos: [{ uri: 'f' }], videos: [{ uri: 'v', capa_uri: 'c' }] };
  ok(midiasDe(c).map((m) => m.uso).join() === 'imagem,video,imagem', 'usos');
  ok(pendenciasParaLiberar(c).length === 2, 'alt e título');
  ok(pendenciasParaLiberar({}).length === 1, 'vazia');
});

Deno.test('ficha do cliente não leva caminho interno nem campo desconhecido', () => {
  const p = {
    titulo: 'T', interno: 'segredo', blocos: [{ titulo: 'a', texto: 'b', autor: 'segredo' }],
    fotos: [{ uri: URI, alt: 'x', legenda: 'y' }], videos: [{ uri: `private/${APP}/v.mp4`, uri_celular: '', capa_uri: URI, titulo: 'v' }],
  };
  const s = fichaParaCliente(p, { [URI]: 'k1', [`private/${APP}/v.mp4`]: 'k2' });
  const j = JSON.stringify(s);
  ok(!j.includes('private/') && !j.includes('segredo'), 'vazou dado interno');
  ok(s.fotos[0].uri === 'k1' && s.videos[0].uri === 'k2' && s.videos[0].capa_uri === 'k1' && s.videos[0].uri_celular === '', 'chaves');
  ok(fichaParaCliente(null, {}).fotos.length === 0, 'vazia');
});
