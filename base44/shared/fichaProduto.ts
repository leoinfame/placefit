// Item 034 — regras puras da ficha completa de produto (sem banco nem rede).
const MB = 1024 * 1024;

export const LIMITES = {
  fotos: 10, videos: 2, blocos: 12, especificacoes: 30,
  imagemBytes: 5 * MB, videoBytes: 50 * MB,
};

const TIPOS_IMAGEM = ['image/jpeg', 'image/png', 'image/webp'];

// Tipo real pelos primeiros bytes; extensão e content-type informados não contam.
export function tipoPorBytes(b: Uint8Array): string | null {
  const txt = (i: number, f: number) => String.fromCharCode(...b.slice(i, f));
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && txt(1, 8) === 'PNG\r\n\x1a\n') return 'image/png';
  if (txt(0, 4) === 'RIFF' && txt(8, 12) === 'WEBP') return 'image/webp';
  if (txt(4, 8) === 'ftyp' && /^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)$/.test(txt(8, 12))) return 'video/mp4';
  return null;
}

export function erroDeMidia(uso: string, tipo: string | null, tamanho: number): string | null {
  if (uso === 'imagem') {
    if (!tipo || !TIPOS_IMAGEM.includes(tipo)) return 'A foto precisa ser JPG, PNG ou WebP.';
    if (!(tamanho > 0) || tamanho > LIMITES.imagemBytes) return 'A foto precisa ter até 5 MB.';
    return null;
  }
  if (tipo !== 'video/mp4') return 'O vídeo precisa ser MP4.';
  if (!(tamanho > 0) || tamanho > LIMITES.videoBytes) return 'O vídeo precisa ter até 50 MB.';
  return null;
}

// Só arquivo privado deste app: nada de link externo.
export function uriPrivada(uri: unknown, appId: string): boolean {
  return typeof uri === 'string' && uri.length < 600 && uri.includes(appId) && /(^|\/)private\//.test(uri)
    && !uri.includes('..') && !uri.includes('://') && !/[\s<>"'?#]/.test(uri);
}

const TEM_HTML = /<\s*[/!?]?\s*[a-z]|<!--|javascript:/i;

// Copia apenas os campos conhecidos; campo estranho é descartado.
export function normalizarConteudo(entrada: any, appId: string) {
  const erros: string[] = [];
  const e = entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? entrada : {};
  const texto = (v: unknown, max: number, campo: string) => {
    const s = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
    if (s.length > max) erros.push(`${campo}: máximo de ${max} caracteres.`);
    if (TEM_HTML.test(s)) erros.push(`${campo}: use só texto, sem HTML ou código.`);
    return s;
  };
  const lista = (v: unknown, max: number, campo: string) => {
    const l = Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [];
    if (l.length > max) erros.push(`${campo}: máximo de ${max}.`);
    return l.slice(0, max);
  };
  const uri = (v: unknown, campo: string, obrigatoria = false) => {
    if (!v && !obrigatoria) return '';
    if (!uriPrivada(v, appId)) { erros.push(`${campo}: arquivo inválido. Envie pelo próprio formulário.`); return ''; }
    return v as string;
  };
  const link = (v: unknown, campo: string) => {
    const s = texto(v, 500, campo);
    if (!s) return '';
    try { if (new URL(s).protocol === 'https:') return s; } catch { /* inválido */ }
    erros.push(`${campo}: use um endereço https://`);
    return '';
  };

  const conteudo = {
    titulo: texto(e.titulo, 120, 'Título'),
    blocos: lista(e.blocos, LIMITES.blocos, 'Blocos de texto').map((b: any, i) => ({
      titulo: texto(b.titulo, 120, `Bloco ${i + 1}, título`),
      texto: texto(b.texto, 4000, `Bloco ${i + 1}, texto`),
    })).filter((b) => b.titulo || b.texto),
    titulo_especificacoes: texto(e.titulo_especificacoes, 120, 'Título das medidas'),
    especificacoes: lista(e.especificacoes, LIMITES.especificacoes, 'Especificações').map((s: any, i) => ({
      nome: texto(s.nome, 80, `Especificação ${i + 1}, nome`),
      valor: texto(s.valor, 120, `Especificação ${i + 1}, valor`),
      unidade: texto(s.unidade, 20, `Especificação ${i + 1}, unidade`),
      fonte: texto(s.fonte, 200, `Especificação ${i + 1}, fonte`),
      fonte_url: link(s.fonte_url, `Especificação ${i + 1}, link da fonte`),
    })).filter((s) => s.nome || s.valor),
    nota_especificacoes: texto(e.nota_especificacoes, 600, 'Observação das medidas'),
    fotos: lista(e.fotos, LIMITES.fotos, 'Fotos').map((f: any, i) => ({
      uri: uri(f.uri, `Foto ${i + 1}`, true),
      alt: texto(f.alt, 200, `Foto ${i + 1}, texto alternativo`),
      legenda: texto(f.legenda, 160, `Foto ${i + 1}, legenda`),
    })),
    videos: lista(e.videos, LIMITES.videos, 'Vídeos').map((v: any, i) => ({
      uri: uri(v.uri, `Vídeo ${i + 1}`, true),
      uri_celular: uri(v.uri_celular, `Vídeo ${i + 1}, versão celular`),
      capa_uri: uri(v.capa_uri, `Vídeo ${i + 1}, capa`),
      titulo: texto(v.titulo, 120, `Vídeo ${i + 1}, título`),
      legenda: texto(v.legenda, 300, `Vídeo ${i + 1}, legenda`),
    })),
  };
  return { conteudo, erros };
}

export function midiasDe(c: any): { uri: string; uso: 'imagem' | 'video' }[] {
  const m: { uri: string; uso: 'imagem' | 'video' }[] = [];
  for (const f of c?.fotos || []) m.push({ uri: f.uri, uso: 'imagem' });
  for (const v of c?.videos || []) {
    m.push({ uri: v.uri, uso: 'video' });
    if (v.uri_celular) m.push({ uri: v.uri_celular, uso: 'video' });
    if (v.capa_uri) m.push({ uri: v.capa_uri, uso: 'imagem' });
  }
  return m.filter((x) => x.uri);
}

// Exigências só para liberar; o rascunho pode ficar incompleto.
export function pendenciasParaLiberar(c: any): string[] {
  const p: string[] = [];
  if (!c?.blocos?.length && !c?.especificacoes?.length && !c?.fotos?.length && !c?.videos?.length) p.push('A ficha está vazia.');
  (c?.fotos || []).forEach((f: any, i: number) => { if (!f.alt) p.push(`Foto ${i + 1}: falta o texto alternativo.`); });
  (c?.especificacoes || []).forEach((s: any, i: number) => { if (!s.nome || !s.valor) p.push(`Especificação ${i + 1}: falta nome ou valor.`); });
  (c?.videos || []).forEach((v: any, i: number) => {
    if (!v.titulo) p.push(`Vídeo ${i + 1}: falta o título.`);
    if (!v.capa_uri) p.push(`Vídeo ${i + 1}: falta a capa.`);
  });
  return p;
}

// Etapa 2: lojas que mostram a ficha ao cliente. Incluir outra só com decisão do Sr. Leo.
export const LOJAS_COM_FICHA = ['muscularfitcombr'];

// Só campos conhecidos, e o caminho interno do arquivo trocado por uma chave sem significado.
export function fichaParaCliente(p: any, chaves: Record<string, string>) {
  const k = (uri: string) => (uri && chaves[uri]) || '';
  return {
    titulo: p?.titulo || '',
    blocos: (p?.blocos || []).map((b: any) => ({ titulo: b.titulo || '', texto: b.texto || '' })),
    titulo_especificacoes: p?.titulo_especificacoes || '',
    especificacoes: (p?.especificacoes || []).map((s: any) => ({
      nome: s.nome || '', valor: s.valor || '', unidade: s.unidade || '', fonte: s.fonte || '', fonte_url: s.fonte_url || '',
    })),
    nota_especificacoes: p?.nota_especificacoes || '',
    fotos: (p?.fotos || []).map((f: any) => ({ uri: k(f.uri), alt: f.alt || '', legenda: f.legenda || '' })),
    videos: (p?.videos || []).map((v: any) => ({
      uri: k(v.uri), uri_celular: k(v.uri_celular), capa_uri: k(v.capa_uri), titulo: v.titulo || '', legenda: v.legenda || '',
    })),
  };
}
