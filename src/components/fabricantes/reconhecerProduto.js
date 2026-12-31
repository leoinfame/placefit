// Reconhece quando um item da tabela do fabricante e o MESMO produto que ja existe no catalogo,
// mesmo com o nome escrito de outro jeito ("c/ Manopla" x "com Manopla", "Pintada" x "Pintado").
//
// Tres respostas possiveis:
//  - igual:  mesmas palavras e mesmas medidas -> pode vincular sozinho
//  - duvida: parecido, mas falta ou sobra alguma palavra -> uma pessoa decide
//  - novo:   nada parecido -> cria produto
// Medida diferente (kg, cm, libras, quantidade) NUNCA e o mesmo produto.

const semAcento = (s) => (s || "").toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const LIGACAO = new Set(["com", "de", "do", "da", "dos", "das", "para", "e", "em", "a", "o", "ou", "ao", "no", "na", "academia"]);

const SINONIMOS = {
  dumbell: "dumbbell", dumbells: "dumbbell", dumbbells: "dumbbell", dumbel: "dumbbell",
  halteres: "halter", bamper: "bumper", kettlebells: "kettlebell", crossover: "cross over",
  speedrope: "speed rope", hitemp: "hi temp", eletr: "eletrostatico", olimpicas: "olimpico", olimpicos: "olimpico",
  pecas: "peca", pcs: "peca", pc: "peca", suportes: "suporte",
};

// Singular e masculino, so para comparar (nunca para exibir)
const raiz = (w) => {
  let r = w;
  if (r.length > 4 && r.endsWith("s") && !r.endsWith("ss")) r = r.slice(0, -1);
  if (r.length > 4 && /(ad|id|ic|et|iv|os|ç|c|t|r|n)a$/.test(r)) r = r.slice(0, -1) + "o";
  return r;
};

const num = (s) => String(parseFloat(String(s).replace(",", ".")));

/** Separa o nome em medidas (com unidade) e palavras. */
export const assinatura = (nome) => {
  let n = semAcento(nome).toLowerCase().replace(/['"‘’“”´`]/g, " ")
    .replace(/\bc\s*\//g, " com ").replace(/\bp\s*\//g, " para ").replace(/\bs\s*\//g, " sem ");
  const medidas = [];
  const tirar = (re, fn) => { n = n.replace(re, (...m) => { medidas.push(fn(...m)); return " "; }); };
  // Dimensoes compostas: 60x28x10cm, 100 x 60 x 2,5
  tirar(/\d+(?:[.,]\d+)?(?:\s*x\s*\d+(?:[.,]\d+)?)+\s*(?:cm|mm|m)?/g, (t) => t.replace(/\s/g, "").replace(/,/g, "."));
  // Polegadas em fracao: 1.1/8, 1.1/2
  tirar(/\d+[.\s]\d+\/\d+/g, (t) => t.replace(/\s/g, ".") + "pol");
  tirar(/(\d+(?:[.,]\d+)?)\s*(?:kgs?|quilos?)\b/g, (_, v) => num(v) + "kg");
  tirar(/(\d+(?:[.,]\d+)?)\s*(?:libras?|lbs?)\b/g, (_, v) => num(v) + "lb");
  tirar(/(\d+(?:[.,]\d+)?)\s*mm\b/g, (_, v) => num(v) + "mm");
  tirar(/(\d+(?:[.,]\d+)?)\s*cm\b/g, (_, v) => num(v) + "cm");
  tirar(/(\d+(?:[.,]\d+)?)\s*(?:mts?|metros?|m)\b/g, (_, v) => String(Math.round(parseFloat(v.replace(",", ".")) * 100)) + "cm");
  tirar(/\d+(?:[.,]\d+)?/g, (t) => num(t));

  const palavras = new Set();
  let depoisDePegada = false;
  for (const bruto of n.replace(/[^a-z]+/g, " ").trim().split(" ")) {
    for (const w of (SINONIMOS[bruto] || bruto).split(" ")) {
      if (!w || LIGACAO.has(w)) continue;
      // O acabamento da pegada e outro atributo: "Pintado Pegada Emborrachada" nao e "Emborrachado Pegada Pintada"
      const r = raiz(w);
      if (w === "pegada") { depoisDePegada = true; continue; }
      palavras.add(depoisDePegada ? `pegada:${r}` : r);
      depoisDePegada = false;
    }
  }
  if (depoisDePegada) palavras.add("pegada");
  return { medidas: medidas.sort().join("|"), palavras };
};

const chaveDe = (a) => `${a.medidas}#${[...a.palavras].sort().join(" ")}`;

// Palavra que muda o produto: se cada nome tem a sua e elas nao batem, sao produtos diferentes.
const GRUPOS_EXCLUDENTES = [
  ["pintado", "emborrachado", "injetado", "texturizado"],
  ["cromado", "preto", "zinco"],
  ["reto", "curvo", "w", "h"],
  ["aberto", "fechado"],
  ["pequeno", "grande"],
  ["simple", "duplo"],
  ["par", "kit"],
  ["pegada:pintado", "pegada:emborrachado", "pegada:injetado", "pegada:cromado", "pegada:recartilhado"],
];
const conflita = (a, b) => GRUPOS_EXCLUDENTES.some((g) => {
  const ga = g.filter((w) => a.has(w));
  const gb = g.filter((w) => b.has(w));
  return ga.length > 0 && gb.length > 0 && !ga.some((w) => gb.includes(w));
});

const semelhanca = (a, b) => {
  let comum = 0;
  for (const w of a) if (b.has(w)) comum++;
  return comum / (a.size + b.size - comum);
};

export const SEMELHANCA_MINIMA = 0.6;

/** Prepara o catalogo uma vez; depois cada consulta e rapida. */
export const criarReconhecedor = (templates) => {
  const porChave = new Map();
  const porMedida = new Map();
  const adicionar = (t) => {
    if (!t?.nome || t.ativo === false) return;
    const a = assinatura(t.nome);
    const k = chaveDe(a);
    if (!porChave.has(k)) porChave.set(k, []);
    porChave.get(k).push(t);
    if (!porMedida.has(a.medidas)) porMedida.set(a.medidas, []);
    porMedida.get(a.medidas).push({ t, palavras: a.palavras });
  };
  templates.forEach(adicionar);

  const buscar = (nome) => {
    const a = assinatura(nome);
    if (a.palavras.size === 0) return { tipo: "novo", candidatos: [] };
    const iguais = porChave.get(chaveDe(a)) || [];
    if (iguais.length === 1) return { tipo: "igual", template: iguais[0], candidatos: iguais };
    if (iguais.length > 1) return { tipo: "duvida", motivo: "Este produto já está repetido no catálogo", candidatos: iguais.slice(0, 5) };

    const candidatos = (porMedida.get(a.medidas) || [])
      .filter((c) => !conflita(a.palavras, c.palavras))
      .map((c) => ({ t: c.t, s: semelhanca(a.palavras, c.palavras) }))
      .filter((c) => c.s >= SEMELHANCA_MINIMA)
      .sort((x, y) => y.s - x.s)
      .slice(0, 5)
      .map((c) => c.t);
    if (candidatos.length) return { tipo: "duvida", motivo: "Nome parecido com produto que já existe", candidatos };
    return { tipo: "novo", candidatos: [] };
  };

  return { buscar, adicionar };
};
