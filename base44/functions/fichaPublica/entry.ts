import { createClientFromRequest } from 'npm:@base44/sdk@0.8.41';
import { computeStorePrice } from '../../shared/loja.ts';
import { LOJAS_COM_FICHA, fichaParaCliente, midiasDe } from '../../shared/fichaProduto.ts';

// Item 034, etapa 2 — ficha LIBERADA para o cliente da loja. Pública e só de leitura.
// Com `cod`: a ficha daquele produto. Sem `cod`: todas as da loja (usado pelo gerador do site).
// Rascunho nunca sai daqui: a resposta é montada apenas a partir de `publicada`.
// O Base44 atende a função assim que ela é gravada, antes de publicar o app.
// Aberta em 23/12/2026 com o "publica" do Sr. Leo. false fecha na hora: só admin recebe a ficha.
const ABERTA_AO_PUBLICO = true;
const VALIDADE = 3600; // segundos; máximo aceito pelo Base44. A página renova ao voltar para a aba.

const chaveDe = async (uri: string) => {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uri));
  return [...new Uint8Array(h)].slice(0, 10).map((b) => b.toString(16).padStart(2, '0')).join('');
};

export default async function (req) {
  try {
    const body = await req.json().catch(() => null);
    const slug = typeof body?.slug === 'string' ? body.slug.trim().toLowerCase() : '';
    const cod = body?.cod;
    if (!slug || (cod !== undefined && (typeof cod !== 'string' || !cod || cod.length > 80))) {
      return Response.json({ error: 'Pedido inválido.' }, { status: 400 });
    }
    const vazio = () => Response.json({ fichas: [] });
    if (!LOJAS_COM_FICHA.includes(slug)) return vazio();

    const base44 = createClientFromRequest(req);
    if (!ABERTA_AO_PUBLICO && (await base44.auth.me().catch(() => null))?.role !== 'admin') return vazio();
    const svc = base44.asServiceRole;
    const [loja] = await svc.entities.LojaConfig.filter({ slug });
    if (!loja?.ativo) return vazio();

    let templates, fichas;
    if (cod) {
      templates = await svc.entities.ProductTemplate.filter({ cod });
      if (!templates.length) return vazio();
      fichas = await svc.entities.FichaProduto.filter({ status: 'publicada', product_id: { $in: templates.map((t) => t.id) } });
    } else {
      fichas = await svc.entities.FichaProduto.filter({ status: 'publicada' }, 'created_date', 500);
      if (!fichas.length) return vazio();
      templates = await svc.entities.ProductTemplate.filter({ id: { $in: fichas.map((f) => f.product_id) } }, 'created_date', 500);
    }
    fichas = fichas.filter((f) => f.status === 'publicada' && f.publicada);
    if (!fichas.length) return vazio();

    // Mesmas condições da vitrine: ativo, disponível nesta loja e com preço.
    const ofertas = await svc.entities.SupplierProduct.filter(
      { supplier_id: loja.revendedor_id, product_id: { $in: fichas.map((f) => f.product_id) } }, 'created_date', 500);
    const aVenda = new Set(ofertas.filter((o) => o.disponivel !== false && computeStorePrice(o) > 0).map((o) => o.product_id));

    const saida = [];
    for (const f of fichas) {
      const t = templates.find((x) => x.id === f.product_id);
      if (!t || t.ativo === false || !aVenda.has(t.id)) continue;
      const chaves = {}, urls = {};
      await Promise.all([...new Set(midiasDe(f.publicada).map((m) => m.uri))].map(async (uri) => {
        chaves[uri] = await chaveDe(uri);
        urls[chaves[uri]] = await svc.integrations.Core.CreateFileSignedUrl({ file_uri: uri, expires_in: VALIDADE })
          .then((r) => r.signed_url).catch((e) => { console.error('fichaPublica, link:', e?.message); return null; });
      }));
      saida.push({ cod: t.cod, conteudo: fichaParaCliente(f.publicada, chaves), urls });
    }
    return Response.json({ fichas: saida });
  } catch (e) {
    console.error('fichaPublica:', e);
    return Response.json({ error: 'Não foi possível carregar a ficha.' }, { status: 500 });
  }
}
