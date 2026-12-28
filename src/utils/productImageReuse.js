const ACCENT = (value = "") => String(value).normalize("NFD").replace(/[\\u0300-\\u036f]/g, "");
const STOP_WORDS = new Set(["de", "da", "do", "das", "dos", "para", "com", "em", "e"]);

export function normalizeProductImageIdentity(value = "") {
  return ACCENT(value)
    .toLowerCase()
    .replace(/\\b\\d+(?:[.,]\\d+)?\\s*(?:kg|kgs|g|gr|gramas?|mm|cm|mts?|metros?|pol|polegadas?)\\b/gi, " ")
    .replace(/\\b\\d+(?:[.,]\\d+)?\\s*[x×]\\s*\\d+(?:[.,]\\d+)?(?:\\s*[x×]\\s*\\d+(?:[.,]\\d+)?)?\\b/gi, " ")
    .replace(/\\b\\d+\\s*(?:pares?|peças?|unidades?|degraus?|barras?)\\b/gi, " ")
    .replace(/\\b\\d+\\s*\\/\\s*\\d+(?:[.,]\\d+)?\\s*[\"”]?/g, " ")
    .replace(/\\b\\d+(?:[.,]\\d+)?\\s*[\"”]/g, " ")
    .replace(/[^a-z0-9\\s]/g, " ")
    .replace(/\\bhalteres\\b/g, "halter")
    .replace(/\\bdumbel{1,2}s?\\b/g, "dumbbell")
    .replace(/\\bpresilhas\\b/g, "presilha")
    .replace(/\\bsuportes\\b/g, "suporte")
    .split(/\\s+/)
    .filter((word) => word && !STOP_WORDS.has(word))
    .join(" ")
    .trim();
}

const ACCESSORY_CATEGORIES = new Set(["Acessórios", "Barras", "Suportes", "Puxadores", "Outros"]);
const ATTRIBUTE_FIELDS = [
  "acabamento", "tipo_anilha", "tipo_furo", "barra_acabamento",
  "bojo_formato", "dumbell_tipo", "piso_formato", "tijolinho_tipo",
];

function compatibleCategory(a, b) {
  return a === b || (ACCESSORY_CATEGORIES.has(a) && ACCESSORY_CATEGORIES.has(b));
}

function compatibleAttributes(target, source) {
  return ATTRIBUTE_FIELDS.every((field) => {
    const a = target?.[field];
    const b = source?.[field];
    if (a == null || a === "" || b == null || b === "") return true;
    return normalizeProductImageIdentity(a) === normalizeProductImageIdentity(b);
  });
}

/**
 * Reaproveita foto apenas quando há identidade de produto inequívoca:
 * mesmo nome-base após remover somente peso/medida/capacidade, categoria
 * compatível, atributos construtivos compatíveis e consenso em uma única URL.
 * Nunca substitui uma foto já informada.
 */
export function findReusableProductPhoto(target, templates = []) {
  if (!target || target.foto || !target.nome) return null;
  const identity = normalizeProductImageIdentity(target.nome);
  if (!identity) return null;

  const candidates = templates.filter((source) =>
    source?.id !== target.id &&
    source?.foto &&
    normalizeProductImageIdentity(source.nome) === identity &&
    compatibleCategory(target.categoria, source.categoria) &&
    (!target.subcategoria || !source.subcategoria ||
      normalizeProductImageIdentity(target.subcategoria) === normalizeProductImageIdentity(source.subcategoria)) &&
    compatibleAttributes(target, source)
  );

  const urls = [...new Set(candidates.map((source) => source.foto))];
  if (urls.length !== 1) return null;

  const source = candidates.find((candidate) =>
    candidate.categoria === target.categoria &&
    target.subcategoria && candidate.subcategoria &&
    normalizeProductImageIdentity(candidate.subcategoria) === normalizeProductImageIdentity(target.subcategoria)
  ) || candidates[0];

  return {
    foto: urls[0],
    foto_reutilizada: true,
    foto_origem_template_id: source.id,
  };
}

export function withReusableProductPhoto(target, templates = []) {
  const match = findReusableProductPhoto(target, templates);
  return match ? { ...target, ...match } : target;
}
