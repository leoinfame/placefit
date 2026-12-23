import { createClientFromRequest } from 'npm:@base44/sdk@0.8.41';
import { secrets } from 'base44:runtime';
import { tipoPorBytes, erroDeMidia, uriPrivada, normalizarConteudo, midiasDe, pendenciasParaLiberar } from '../../shared/fichaProduto.ts';

// Item 034 — ficha completa de produto. Só admin. Não toca em ProductTemplate, preço nem oferta.
// Ações: obter | validarMidia | salvar | liberar | retirar
const erro = (status: number, error: string, extra = {}) => Response.json({ error, ...extra }, { status });

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (user?.role !== 'admin') return erro(403, 'Acesso restrito a administradores.');

    const appId = secrets.get('BASE44_APP_ID');
    const svc = base44.asServiceRole;
    const body = await req.json().catch(() => ({}));
    const { acao, product_id } = body;

    const assinar = async (uri: string, expires_in: number) =>
      (await svc.integrations.Core.CreateFileSignedUrl({ file_uri: uri, expires_in })).signed_url as string;

    // Lê só o começo do arquivo para conferir tipo real e tamanho.
    const conferir = async (uri: string, uso: string): Promise<string | null> => {
      if (!uriPrivada(uri, appId)) return 'Arquivo inválido.';
      const r = await fetch(await assinar(uri, 120), { headers: { Range: 'bytes=0-15' }, signal: AbortSignal.timeout(15000) });
      if (r.status === 415) return 'O conteúdo do arquivo não corresponde ao tipo dele. Use JPG, PNG, WebP ou MP4.';
      if (!r.ok || !r.body) return 'Não foi possível ler o arquivo enviado.';
      const total = r.headers.get('content-range')?.split('/')[1] || (r.status === 200 ? r.headers.get('content-length') : null);
      const leitor = r.body.getReader();
      let b = new Uint8Array(0);
      while (b.length < 16) {
        const { done, value } = await leitor.read();
        if (done) break;
        const j = new Uint8Array(b.length + value.length); j.set(b); j.set(value, b.length); b = j;
      }
      await leitor.cancel().catch(() => {});
      return erroDeMidia(uso, tipoPorBytes(b), Number(total) || 0);
    };

    if (acao === 'validarMidia') {
      if (!['imagem', 'video'].includes(body.uso)) return erro(400, 'Uso inválido.');
      const problema = await conferir(body.uri, body.uso);
      if (problema) return erro(400, problema);
      return Response.json({ ok: true, url: await assinar(body.uri, 3600) });
    }

    if (typeof product_id !== 'string' || !/^[a-f0-9]{24}$/.test(product_id)) return erro(400, 'Produto inválido.');
    const [produto] = await svc.entities.ProductTemplate.filter({ id: product_id });
    if (!produto) return erro(404, 'Produto não encontrado.');
    const ler = async () => (await svc.entities.FichaProduto.filter({ product_id }, 'created_date', 1))[0];
    const ficha = await ler();

    // Sempre relê: a data devolvida pela gravação tem outro formato e quebraria a checagem de versão.
    const responder = async () => {
      const f = await ler();
      const uris = [...new Set(midiasDe(f?.rascunho).map((m) => m.uri))];
      const urls = {};
      await Promise.all(uris.map(async (u) => { urls[u] = await assinar(u, 3600).catch(() => null); }));
      return Response.json({
        ficha: f ? {
          rascunho: f.rascunho || null, status: f.status, publicada_em: f.publicada_em || null, versao: f.updated_date,
          alterada: !!f.publicada && JSON.stringify(f.publicada) !== JSON.stringify(f.rascunho),
        } : null,
        urls,
      });
    };

    if (acao === 'obter') return await responder();

    // Evita que uma aba antiga apague o que outra pessoa salvou.
    if ((ficha?.updated_date || null) !== (body.versao || null)) {
      return erro(409, 'Esta ficha foi alterada em outra janela. Feche e abra de novo antes de continuar.');
    }

    if (acao === 'salvar') {
      const { conteudo, erros } = normalizarConteudo(body.conteudo, appId);
      if (erros.length) return erro(400, erros[0], { erros });
      const conhecidas = new Set(midiasDe(ficha?.rascunho).map((m) => m.uso + m.uri));
      const novas = midiasDe(conteudo).filter((m) => !conhecidas.has(m.uso + m.uri));
      const problemas = (await Promise.all(novas.map((m) => conferir(m.uri, m.uso)))).filter(Boolean);
      if (problemas.length) return erro(400, problemas[0]);
      if (ficha) await svc.entities.FichaProduto.update(ficha.id, { rascunho: conteudo });
      else await svc.entities.FichaProduto.create({ product_id, status: 'rascunho', rascunho: conteudo });
      return await responder();
    }

    if (!ficha) return erro(404, 'Salve o rascunho primeiro.');

    if (acao === 'liberar') {
      const pend = pendenciasParaLiberar(ficha.rascunho);
      if (pend.length) return erro(400, pend[0], { erros: pend });
      await svc.entities.FichaProduto.update(ficha.id, {
        publicada: ficha.rascunho, status: 'publicada', publicada_em: new Date().toISOString(), publicada_por: user.id,
      });
      return await responder();
    }

    if (acao === 'retirar') {
      await svc.entities.FichaProduto.update(ficha.id, {
        publicada: null, status: 'rascunho', publicada_em: null, publicada_por: null,
      });
      return await responder();
    }

    return erro(400, 'Ação inválida.');
  } catch (e) {
    console.error('fichaProduto:', e);
    return erro(500, 'Não foi possível concluir. Tente de novo.');
  }
}
