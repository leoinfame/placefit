// Item 008 (16/10/2026): importacao de tabela de fabricante DIRETO no catalogo padronizado.
// Todo produto importado vira (ou reaproveita) um ProductTemplate e ganha um SupplierProduct do fabricante,
// para aparecer automaticamente no Catalogo Geral, no Ver Catalogo da revenda, no Baixar Tabela,
// em Meus Produtos e no orcamento. NAO grava mais na entidade antiga Product.
import { base44 } from "@/api/base44Client";
import { findReusableProductPhoto } from "@/utils/productImageReuse";
import { criarReconhecedor } from "@/components/fabricantes/reconhecerProduto";

export const CATEGORIAS_CATALOGO = ["Anilhas", "Halteres", "Dumbbells", "Tijolinhos", "Pisos", "Colchonetes", "Kettlebells", "Kits", "Barras", "Puxadores", "Suportes", "Acessórios", "Estruturas", "Outros"];

// Padrao de codigos do catalogo para itens novos: PREFIXO-N### (ex.: ACE-N111, KIT-N059, PIS-N002)
const PREFIXO_CATEGORIA = {
  "Anilhas": "ANI", "Halteres": "HAL", "Dumbbells": "DUM", "Tijolinhos": "TIJ", "Pisos": "PIS",
  "Colchonetes": "COL", "Kettlebells": "KET", "Kits": "KIT", "Barras": "BAR", "Puxadores": "PUX",
  "Suportes": "SUP", "Acessórios": "ACE", "Estruturas": "EST", "Outros": "OUT",
};

const semAcento = (s) => (s || "").toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export const normalizarNome = (s) => semAcento(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();

// Categoria que nao existe no catalogo vai para Acessorios (decisao do Sr. Leo, 16/10/2026)
export const normalizarCategoria = (c) => {
  const n = normalizarNome(c);
  const achada = CATEGORIAS_CATALOGO.find(cat => normalizarNome(cat) === n);
  return achada || "Acessórios";
};

export const normalizarUnidade = (u) => {
  const n = normalizarNome(u);
  if (["par", "pares"].includes(n)) return "par";
  if (["kg", "quilo", "kilo"].includes(n)) return "kg";
  if (["m2", "m 2", "metro quadrado", "metros quadrados"].includes(n) || (u || "").includes("²")) return "m²";
  if (["kit", "kits", "conjunto"].includes(n)) return "kit";
  return "peça";
};

const numero = (v) => {
  if (v == null) return null;
  let s = String(v).replace(/[R$\s]/g, "");
  if (!s) return null;
  // aceita 1.234,56 e 1234.56
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
};

// Mapeia colunas pelo NOME do cabecalho; se nao reconhecer, cai no padrao posicional antigo
// nome,codigo,categoria,unidade,peso,dimensoes,preco,foto
const ALIASES = {
  nome: ["nome", "produto", "descricao", "nome do produto", "item"],
  cod: ["codigo", "cod", "sku", "referencia", "ref", "cod origem"],
  categoria: ["categoria", "grupo", "linha"],
  und: ["unidade", "und", "un", "unid"],
  peso: ["peso", "peso kg", "kg"],
  dimensoes: ["dimensoes", "dimensao", "medidas", "medida"],
  preco: ["preco", "valor", "preco unitario", "preco fabrica", "preco r", "preco de fabrica", "valor unitario"],
  foto: ["foto", "imagem", "url foto", "url imagem"],
};
export const mapearColunas = (headers) => {
  const norm = headers.map(h => normalizarNome(h));
  const idx = {};
  for (const [campo, nomes] of Object.entries(ALIASES)) {
    const i = norm.findIndex(h => nomes.includes(h));
    if (i >= 0) idx[campo] = i;
  }
  const reconheceu = idx.nome != null && idx.cod != null && idx.preco != null;
  if (!reconheceu) {
    return { nome: 0, cod: 1, categoria: 2, und: 3, peso: 4, dimensoes: 5, preco: 6, foto: 7, _posicional: true };
  }
  return idx;
};

export const linhaParaItem = (values, idx) => ({
  nome: (values[idx.nome] || "").trim(),
  cod: (values[idx.cod] || "").trim(),
  categoria: idx.categoria != null ? (values[idx.categoria] || "").trim() : "",
  und: idx.und != null ? (values[idx.und] || "").trim() : "",
  peso: idx.peso != null ? numero(values[idx.peso]) : null,
  dimensoes: idx.dimensoes != null ? (values[idx.dimensoes] || "").trim() : "",
  preco: numero(values[idx.preco]),
  foto: idx.foto != null ? (values[idx.foto] || "").trim() : "",
});

const proximoCodigo = (prefixo, codigosUsados) => {
  const re = new RegExp(`^${prefixo}-N(\\d+)$`);
  let max = 0;
  for (const c of codigosUsados) {
    const m = re.exec(c || "");
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  let n = max + 1;
  let cod = `${prefixo}-N${String(n).padStart(3, "0")}`;
  while (codigosUsados.has(cod)) { n++; cod = `${prefixo}-N${String(n).padStart(3, "0")}`; }
  return cod;
};

const carregarCatalogo = async (fabricante) => {
  const [templates, spsFab] = await Promise.all([
    base44.entities.ProductTemplate.list("cod", 10000),
    base44.entities.SupplierProduct.filter({ fabricante_id: fabricante.id }, null, 10000),
  ]);
  const spPorCodOrigem = new Map();
  const spPorProduto = new Map();
  for (const sp of spsFab) {
    if (sp.cod_origem) spPorCodOrigem.set(sp.cod_origem.trim().toUpperCase(), sp);
    spPorProduto.set(sp.product_id, sp);
  }
  return { templates, spPorCodOrigem, spPorProduto };
};

const UNIDADES_QUE_MUDAM_O_PRECO = ["par", "kg", "kit", "m²"];
const unidadeDiferente = (item, t) => {
  if (!item.und || !t.und) return false;
  const a = normalizarUnidade(item.und), b = normalizarUnidade(t.und);
  return a !== b && (UNIDADES_QUE_MUDAM_O_PRECO.includes(a) || UNIDADES_QUE_MUDAM_O_PRECO.includes(b));
};
const TEM_PESO_NO_NOME = /\d\s*(kgs?|quilos?|libras?|lbs?)\b/i;

/**
 * Analisa a tabela SEM GRAVAR NADA. Cada linha volta com um tipo:
 *  atualizar (SKU ja importado), igual (mesmo produto), duvida (a pessoa decide), novo, erro.
 */
export async function analisarItens({ fabricante, itens }) {
  const { templates, spPorCodOrigem, spPorProduto } = await carregarCatalogo(fabricante);
  const reconhecedor = criarReconhecedor(templates);
  const inativoPorNome = new Map(templates.filter(t => t.ativo === false).map(t => [normalizarNome(t.nome), t]));

  const procurar = (item) => {
    // Tabela com o peso so na coluna: "Anilha Pintada" + 5 procura por "Anilha Pintada 5kg"
    const pesoSoNaColuna = item.peso > 0 && !TEM_PESO_NO_NOME.test(item.nome);
    if (pesoSoNaColuna) {
      const comPeso = reconhecedor.buscar(`${item.nome} ${item.peso}kg`);
      if (comPeso.tipo !== "novo") return comPeso;
    }
    const r = reconhecedor.buscar(item.nome);
    if (r.tipo !== "igual") return r;
    const t = r.template;
    if (pesoSoNaColuna && t.peso_kg > 0 && Math.abs(t.peso_kg - item.peso) > 0.01) {
      return { tipo: "duvida", motivo: "Mesmo nome, peso diferente", candidatos: [t] };
    }
    return r;
  };

  const plano = itens.map((item, i) => {
    const base = { linha: i + 1, item, candidatos: [] };
    if (!item.nome || !item.cod) return { ...base, tipo: "erro", motivo: `Linha ${i + 1}: nome e código são obrigatórios.` };
    if (!(item.preco > 0)) return { ...base, tipo: "erro", motivo: `${item.cod}: sem preço válido.` };
    if (spPorCodOrigem.has(item.cod.trim().toUpperCase())) return { ...base, tipo: "atualizar" };

    const r = procurar(item);
    if (r.tipo === "novo") {
      const inativo = inativoPorNome.get(normalizarNome(item.nome));
      if (inativo) return { ...base, tipo: "duvida", motivo: "Este produto existe, mas está desativado no catálogo", candidatos: [inativo] };
      return { ...base, tipo: "novo", escolha: "novo" };
    }
    if (r.tipo === "duvida") return { ...base, tipo: "duvida", motivo: r.motivo, candidatos: r.candidatos };

    const t = r.template;
    if (unidadeDiferente(item, t)) return { ...base, tipo: "duvida", motivo: `Mesmo nome, unidade diferente (catálogo: ${t.und})`, candidatos: [t] };
    const atual = spPorProduto.get(t.id);
    if (atual?.cod_origem) return { ...base, tipo: "duvida", motivo: `Este fabricante já tem preço nesse produto com o código ${atual.cod_origem}; vincular troca o código e o preço`, candidatos: [t] };
    return { ...base, tipo: "igual", candidatos: [t], escolha: t.id };
  });

  // Duas linhas da tabela no mesmo produto: a segunda apagaria o preco da primeira
  const porDestino = new Map();
  for (const p of plano) {
    if (p.tipo !== "igual" && p.tipo !== "novo") continue;
    const k = p.tipo === "igual" ? p.escolha : `novo:${normalizarNome(p.item.nome)}:${p.item.peso ?? ""}`;
    porDestino.set(k, [...(porDestino.get(k) || []), p]);
  }
  for (const grupo of porDestino.values()) {
    if (grupo.length < 2) continue;
    for (const p of grupo) {
      p.tipo = "duvida";
      p.motivo = "Aparece mais de uma vez nesta tabela";
      delete p.escolha;
    }
  }
  return plano;
}

/**
 * Grava o plano conferido na tela.
 * decisoes: { [linha]: id do template | "novo" | "pular" }. Linha sem decisao NAO e gravada.
 * @returns {{criados:number, vinculados:number, atualizados:number, pulados:number, erros:string[], novosTemplates:Array}}
 */
export async function importarItensNoCatalogo({ fabricante, plano, decisoes, onProgress }) {
  const fabNome = fabricante.nome_fantasia || fabricante.razao_social || "";
  const { templates, spPorCodOrigem, spPorProduto } = await carregarCatalogo(fabricante);
  const codigosUsados = new Set(templates.map(t => t.cod));
  const templatePorId = new Map(templates.map(t => [t.id, t]));
  const usadosNestaTabela = new Set();

  const res = { criados: 0, vinculados: 0, atualizados: 0, pulados: 0, erros: [], novosTemplates: [] };
  let i = 0;
  for (const { linha, item, tipo, motivo } of plano) {
    i++;
    onProgress?.(i, plano.length);
    try {
      if (tipo === "erro") { res.erros.push(motivo); continue; }
      const chaveCod = item.cod.trim().toUpperCase();

      // 1) Mesmo SKU do fabricante ja importado => atualiza preco
      const spExistente = spPorCodOrigem.get(chaveCod);
      if (spExistente) {
        await base44.entities.SupplierProduct.update(spExistente.id, { preco: item.preco, disponivel: true, fabricante_nome: fabNome });
        res.atualizados++;
        continue;
      }

      const escolha = decisoes[linha];
      if (!escolha || escolha === "pular") { res.pulados++; continue; }

      let tmpl;
      let criouTemplate = false;
      if (escolha === "novo") {
        // 2) Cria template novo no padrao de codigos do catalogo
        const categoria = normalizarCategoria(item.categoria);
        const prefixo = PREFIXO_CATEGORIA[categoria] || "ACE";
        const cod = proximoCodigo(prefixo, codigosUsados);
        const dados = { nome: item.nome, cod, categoria, und: normalizarUnidade(item.und), ativo: true };
        if (item.peso != null) dados.peso_kg = item.peso;
        if (item.foto) dados.foto = item.foto;
        else Object.assign(dados, findReusableProductPhoto(dados, templates) || {});
        if (item.dimensoes) dados.descricao_padrao = `${item.nome} — ${item.dimensoes}`;
        tmpl = await base44.entities.ProductTemplate.create(dados);
        codigosUsados.add(cod);
        templates.push(tmpl); // permite reaproveitar a foto entre variações importadas na mesma tabela
        criouTemplate = true;
        res.novosTemplates.push({ cod, nome: item.nome, cod_origem: item.cod });
      } else {
        tmpl = templatePorId.get(escolha);
        if (!tmpl) { res.erros.push(`${item.cod}: o produto escolhido não existe mais no catálogo.`); continue; }
        if (usadosNestaTabela.has(tmpl.id)) { res.erros.push(`${item.cod}: outra linha desta tabela já usou "${tmpl.nome}".`); continue; }
      }
      usadosNestaTabela.add(tmpl.id);

      // Se o fabricante ja tem preco nesse template, atualiza em vez de duplicar
      const spMesmoProduto = spPorProduto.get(tmpl.id);
      if (spMesmoProduto) {
        await base44.entities.SupplierProduct.update(spMesmoProduto.id, { preco: item.preco, disponivel: true, cod_origem: item.cod, fabricante_nome: fabNome });
        spPorCodOrigem.set(chaveCod, spMesmoProduto);
        res.atualizados++;
        continue;
      }

      const sp = await base44.entities.SupplierProduct.create({
        fabricante_id: fabricante.id,
        fabricante_nome: fabNome,
        product_id: tmpl.id,
        preco: item.preco,
        margem: 0,
        disponivel: true,
        cod_origem: item.cod,
      });
      spPorCodOrigem.set(chaveCod, sp);
      spPorProduto.set(tmpl.id, sp);
      if (criouTemplate) res.criados++; else res.vinculados++;
    } catch (e) {
      console.error("Erro ao importar item", item, e);
      res.erros.push(`${item.cod || "linha " + linha}: ${e?.message || "erro"}`);
    }
  }
  return res;
}
