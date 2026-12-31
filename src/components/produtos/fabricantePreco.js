// Um produto pode ter o preço de vários fabricantes na tabela do revendedor.
// Só um fica em uso (disponivel !== false), e é o que a loja mostra. Os outros ficam guardados.

export const estaAtivo = (sp) => sp.disponivel !== false;

// Mesma conta da loja (base44/shared/loja.ts): promocional tem prioridade, senão preço + margem.
export const precoVenda = (sp, margem = sp.margem) => {
  const promocional = Number(sp.sale_price) || 0;
  if (promocional > 0) return promocional;
  return Math.round((Number(sp.preco) || 0) * (1 + (Number(margem) || 0) / 100) * 100) / 100;
};

// Mais barato primeiro; sem preço vai para o fim.
const porPreco = (a, b) => (precoVenda(a) || Infinity) - (precoVenda(b) || Infinity) || 0;

const compararPreco = (a, b) => {
  const r = porPreco(a, b);
  return Number.isNaN(r) ? 0 : r;
};

/**
 * Recebe [{ sp, tmpl }] e devolve uma linha por produto:
 *  sp     = preço em uso (ou o mais barato, só para exibir, quando todos estão ocultos)
 *  emUso  = existe um preço ativo
 *  ativos = quantos estão ativos (mais de 1 = o produto aparece repetido na loja)
 *  opcoes = todos os preços do produto
 */
export const juntarPorProduto = (itens) => {
  const mapa = new Map();
  for (const { sp, tmpl } of itens) {
    if (!mapa.has(tmpl.id)) mapa.set(tmpl.id, { tmpl, opcoes: [] });
    mapa.get(tmpl.id).opcoes.push(sp);
  }
  return [...mapa.values()].map(({ tmpl, opcoes }) => {
    const ordenadas = [...opcoes].sort(compararPreco);
    const ativas = ordenadas.filter(estaAtivo);
    return { tmpl, sp: ativas[0] || ordenadas[0], emUso: ativas.length > 0, ativos: ativas.length, opcoes: ordenadas };
  });
};

const precisaEscolher = (v) => !v.emUso && v.opcoes.length > 1;

// Publicar nunca liga dois fabricantes: sem um em uso, a pessoa escolhe antes.
export const planejarPublicacao = (variations) => ({
  updates: variations.filter((v) => !v.emUso && v.opcoes.length === 1).map((v) => ({ id: v.sp.id, disponivel: true })),
  semEscolha: variations.filter(precisaEscolher),
});

export const planejarOcultar = (variations) =>
  variations.flatMap((v) => v.opcoes.map((sp) => ({ id: sp.id, disponivel: false })));

// A margem vale só para o preço em uso; cada fabricante guardado mantém a sua.
export const planejarMargem = (variations, margem) => ({
  updates: variations.filter((v) => !precisaEscolher(v)).map((v) => ({ id: v.sp.id, margem })),
  semEscolha: variations.filter(precisaEscolher),
});

export const planejarEscolha = (variation, spId, margem) =>
  variation.opcoes.map((sp) => sp.id === spId
    ? { id: sp.id, disponivel: true, margem: Number(margem) || 0 }
    : { id: sp.id, disponivel: false, margem: Number(sp.margem) || 0 });

export const fabricantesDe = (variations) =>
  [...new Set(variations.flatMap((v) => v.opcoes.map((sp) => sp.fabricante_nome)).filter(Boolean))];

// Para listas de venda: tira o preço guardado e mantém o que está em uso.
export const semGuardados = (sps) => {
  const itens = sps.filter((sp) => sp.product_id).map((sp) => ({ sp, tmpl: { id: sp.product_id } }));
  const manter = new Set(juntarPorProduto(itens).flatMap((v) => v.ativos > 1 ? v.opcoes.filter(estaAtivo) : [v.sp]).map((sp) => sp.id));
  return sps.filter((sp) => !sp.product_id || manter.has(sp.id));
};
