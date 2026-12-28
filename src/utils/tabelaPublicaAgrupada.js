// Agrupa a tabela pública somente pelo grupo_variacao explícito do template.
// Sem grupo_variacao, o item continua sendo uma linha própria.
export const chaveGrupoTabelaPublica = (item) => {
  const gv = String(item?.grupo_variacao || "").trim();
  if (!gv) return `single|${item?.cod || ""}|${item?.nome || ""}`;
  return `gv|${gv.toLowerCase()}|${item?.categoria || ""}`;
};

const rotuloVariacao = (item) => {
  const rotulo = String(item?.variacao_rotulo || "").trim();
  if (rotulo) return rotulo;
  if (item?.peso_kg != null && item.peso_kg !== "") {
    return `${String(item.peso_kg).replace(".", ",")} kg`;
  }
  return item?.nome || "";
};

const natural = (a, b) => String(a || "").localeCompare(String(b || ""), "pt-BR", { numeric: true });

export function agruparItensTabelaPublica(itens = []) {
  const mapa = new Map();
  for (const item of itens || []) {
    const key = chaveGrupoTabelaPublica(item);
    const gv = String(item?.grupo_variacao || "").trim();
    if (!mapa.has(key)) {
      mapa.set(key, {
        key,
        nome: gv || item?.nome || "",
        categoria: item?.categoria || "Outros",
        isGrouped: Boolean(gv),
        foto: "",
        variacoes: [],
      });
    }
    const grupo = mapa.get(key);
    if (!grupo.foto && item?.foto) grupo.foto = item.foto;
    grupo.variacoes.push({
      cod: item?.cod || "",
      nome: item?.nome || "",
      rotulo: rotuloVariacao(item),
      peso_kg: item?.peso_kg ?? null,
      und: item?.und || "peça",
      preco: Number(item?.preco) || 0,
    });
  }
  return [...mapa.values()].map((grupo) => ({
    ...grupo,
    variacoes: grupo.variacoes.sort((a, b) => natural(a.rotulo || a.nome, b.rotulo || b.nome)),
  }));
}