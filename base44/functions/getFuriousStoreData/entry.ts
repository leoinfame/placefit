import { createClientFromRequest } from "npm:@base44/sdk@0.8.41";
import { fotosPorGrupo, medidaDoRotulo } from "../../shared/loja.ts";

// Vitrine pública e somente leitura da Furious Equipment.
// O fabricante é fixo no servidor: o visitante não consegue consultar outra empresa.
const FURIOUS_ID = "6a7a72ae9d7d60af7fcd1376";

async function fetchAll(filterFn, pageSize = 500) {
  const byId = new Map();
  let skip = 0;
  while (true) {
    const batch = await filterFn(pageSize, skip);
    for (const item of batch || []) byId.set(item.id, item);
    if (!batch || batch.length < pageSize) break;
    skip += pageSize;
  }
  return [...byId.values()];
}

// Normaliza medidas e pesos que aparecem no nome para reunir SKUs da mesma família.
// O grupo_variacao cadastrado na PlaceFit sempre tem prioridade.
// Normaliza medidas e pesos que aparecem no nome para reunir SKUs da mesma família.
// O grupo_variacao cadastrado na PlaceFit sempre tem prioridade.
const familyName = (name) => (name || "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|kgs|g|gr|lbs?|mm|cm|mts?|metros?|pol|polegadas?)\b/gi, " ")
  .replace(/\b\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?)?(?:\s*(?:mm|cm|mts?|m))?\b/gi, " ")
  .replace(/ø\s*\d+(?:[.,]\d+)?\s*(?:mm|cm)?/gi, " ")
  .replace(/\b\d+\s*\/\s*\d+\s*["”]/g, " ")
  .replace(/\s+/g, " ").replace(/[·,;–—-]+$/g, "").replace(/[,;]\s*$/g, "").trim();

const familyTitle = (name) => (name || "")
  .replace(/ø\s*/gi, " ")
  .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|kgs|g|gr|lbs?|mm|cm|mts?|metros?|pol|polegadas?)\b/gi, " ")
  .replace(/\b\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?)?(?:\s*(?:mm|cm|mts?|m))?\b/gi, " ")
  .replace(/\b\d+\s*\/\s*\d+\s*["”]/g, " ")
  .replace(/\s+/g, " ").replace(/[·,;–—-]+$/g, "").replace(/[\s,;]+$/g, "").trim();

const variationLabel = (t) => {
  if (t.variacao_rotulo) return t.variacao_rotulo;
  if (Number(t.peso_kg) > 0) return String(t.peso_kg) + " kg";
  const name = t.nome || "";
  const measures = name.match(/\d+(?:[.,]\d+)?\s*(?:kg|kgs|g|gr|lbs?|mm|cm|mts?|metros?)|\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?)?(?:\s*(?:mm|cm|mts?|m))?|ø\s*\d+(?:[.,]\d+)?\s*(?:mm|cm)?/i);
  return measures ? measures[0] : name;
};

const groupKey = (t) => t.grupo_variacao
  ? "gv|" + t.grupo_variacao
  : "family|" + (t.categoria || "") + "|" + familyName(t.nome);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }

  try {
    const base44 = createClientFromRequest(req);
    const sr = base44.asServiceRole.entities;

    const fabricantes = await sr.Fabricante.filter({ id: FURIOUS_ID });
    const fabricante = fabricantes?.[0];
    if (!fabricante || fabricante.ativo === false || fabricante.aprovado !== true) {
      return Response.json({ error: "Catálogo Furious indisponível." }, { status: 404, headers: corsHeaders(req) });
    }

    const offers = await fetchAll((limit, skip) =>
      sr.SupplierProduct.filter({ fabricante_id: FURIOUS_ID }, "id", limit, skip)
    );
    const available = offers.filter(sp => sp.disponivel !== false && sp.product_id);
    const productIds = [...new Set(available.map(sp => sp.product_id))];

    const templates = productIds.length
      ? await fetchAll((limit, skip) =>
          sr.ProductTemplate.filter({ id: { $in: productIds } }, "id", limit, skip)
        )
      : [];
    const templateById = new Map(templates.map(t => [t.id, t]));
    const activeTemplates = templates.filter(t => t.ativo !== false);
    const photosByGroup = fotosPorGrupo(activeTemplates);

    const missingTemplateCount = available.filter(sp => !templateById.has(sp.product_id)).length;
    const inactiveTemplateCount = available.filter(sp => templateById.has(sp.product_id) && templateById.get(sp.product_id).ativo === false).length;

    const items = available.map(sp => {
      const t = templateById.get(sp.product_id);
      if (!t || t.ativo === false) return null;
      const rawPrice = Number(sp.preco);
      const price = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;
      return { sp, t, price };
    }).filter(Boolean);

    const groups = new Map();
    for (const item of items) {
      const { sp, t, price } = item;
      const key = groupKey(t);
      const gv = t.grupo_variacao;
      if (!groups.has(key)) {
        groups.set(key, {
          id: key,
          nome: gv || familyTitle(t.nome) || t.nome,
          categoria: t.categoria || "Outros",
          subcategoria: t.subcategoria || "",
          foto: (gv && photosByGroup[gv]) || t.foto || "",
          und: t.und || "",
          descricao: t.descricao_padrao || "",
          variacoes: [],
        });
      }
      groups.get(key).variacoes.push({
        sp_id: sp.id,
        product_id: t.id,
        nome: t.nome,
        cod: t.cod || "",
        cod_origem: sp.cod_origem || "",
        rotulo: variationLabel(t),
        peso_kg: t.peso_kg ?? null,
        preco: price,
        tem_preco: price !== null,
      });
    }

    const products = [...groups.values()].map(g => {
      g.variacoes.sort((a, b) => (a.rotulo || b.rotulo)
        ? (medidaDoRotulo(a.rotulo) - medidaDoRotulo(b.rotulo)) ||
          String(a.rotulo).localeCompare(String(b.rotulo), "pt-BR")
        : (a.peso_kg || 0) - (b.peso_kg || 0));

      const weightCategories = ["Anilhas", "Halteres", "Dumbbells", "Kettlebells"];
      const weighted = weightCategories.includes(g.categoria);
      const withPrice = g.variacoes.filter(v => v.preco !== null);
      if (weighted && withPrice.some(v => Number(v.peso_kg) > 0)) {
        g.tem_pesos = true;
        g.preco_por_kg = Math.min(...withPrice.filter(v => Number(v.peso_kg) > 0).map(v => v.preco / v.peso_kg));
      } else {
        g.tem_pesos = false;
        g.preco = withPrice.length ? Math.min(...withPrice.map(v => v.preco)) : null;
      }
      g.tem_preco = withPrice.length > 0;
      return g;
    }).sort((a,b) => a.categoria.localeCompare(b.categoria, "pt-BR") || a.nome.localeCompare(b.nome, "pt-BR"));

    const publicManufacturer = {
      nome: fabricante.nome_fantasia || fabricante.razao_social || "Furious Equipment",
      logo_url: fabricante.logomarca || "",
      site: fabricante.site || "",
      whatsapp: fabricante.whatsapp || fabricante.telefone || "",
      email: fabricante.email || "",
      endereco: fabricante.endereco || "",
      cidade: fabricante.cidade || "",
      estado: fabricante.estado || "",
      historia: fabricante.historia_empresa || "",
      formas_pagamento: fabricante.formas_pagamento || "",
      condicoes_pagamento: fabricante.condicoes_pagamento || "",
      prazo_entrega: fabricante.prazo_entrega || "",
      prazo_producao: fabricante.prazo_producao || "",
      informacoes_frete: fabricante.informacoes_frete || "",
      politica_troca: fabricante.politica_troca || "",
    };

    return Response.json({
      fabricante: publicManufacturer,
      products,
      total_products: products.length,
      total_variations: items.length,
      total_source_offers: available.length,
      omitted_offers: Math.max(0, available.length - items.length),
      omitted_missing_template: missingTemplateCount,
      omitted_inactive_template: inactiveTemplateCount,
      updated_at: new Date().toISOString(),
    }, { headers: corsHeaders(req) });
  } catch (error) {
    console.error("getFuriousStoreData:", error);
    return Response.json({ error: "Não foi possível carregar o catálogo Furious." }, { status: 500, headers: corsHeaders(req) });
  }
});

function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const allowed = [
    "https://furious-equipment-995d4df8.base44.app",
    "https://furiousequipment.com.br",
    "https://www.furiousequipment.com.br",
    "http://localhost:5173",
  ];
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : "https://furious-equipment-995d4df8.base44.app",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
    "Cache-Control": "public, max-age=60, s-maxage=120",
  };
}