// ─── Treinar o Léo V1: regras iniciais (semente) ─────────────────────────────
// As instruções são cortadas dos prompts fixos que já estão no ar (PROMPT_LEO, PROMPT_GERENTE e o bloco
// REGRAS DO ORÇAMENTO do PROMPT_PARSER), para que a primeira publicação mude o mínimo possível.
// Única diferença de texto: a regra do "chefe" sai da SAUDAÇÃO (vendedor) e do COMO FALAR (gerente)
// e vira uma regra geral só. As travas descrevem o que o código já garante: aparecem na tela, não no prompt.

import { PROMPT_LEO } from './respondedorLeo.ts';
import { PROMPT_GERENTE } from './gerenteRespondedor.ts';
import { REGRAS_ORCAMENTO_FIXAS } from './orcamentoGerente.ts';
import type { Regra } from './leoRegras.ts';

const CHEFE_LEO = '- Nunca chame ninguém de "chefe" (nem patrão, mestre, querido...). Sem vocativo de tratamento.\n';
const CHEFE_GERENTE = '- Nunca chame o dono de "chefe" nem use outro tratamento (patrão, mestre...). Fale direto, sem vocativo.\n';

/** Corta o prompt nas seções (títulos em maiúsculas sozinhos na linha). */
export function secoes(prompt: string, fim: string): Array<{ titulo: string; texto: string }> {
  const corpo = prompt.slice(0, prompt.indexOf(fim)).trim();
  const partes = corpo.split(/\n\n(?=[A-ZÀ-Ý][A-ZÀ-Ý ()\/]+\n)/);
  return partes.map((p) => ({ titulo: p.split('\n')[0].trim(), texto: p.trim() }));
}

const MOTIVO_SEMENTE = 'Regra que já valia no prompt fixo antes da V1.';

export function regrasSemente(): Regra[] {
  const out: Regra[] = [];
  out.push({
    chave: 'geral-chefe', escopo: 'geral', ordem: 5, tipo: 'instrucao', ativa: true,
    texto: 'TRATAMENTO\n- Nunca chame ninguém de "chefe" (nem patrão, mestre, querido...). Sem vocativo de tratamento.',
    motivo: 'Decisão do dono: ninguém é chamado de "chefe". Valia separado no vendedor e no gerente; virou uma regra só.'
  });

  // Vendedor (cliente no 8509)
  const leo = secoes(PROMPT_LEO, 'FORMATO DA RESPOSTA (JSON)');
  const nomesLeo: Record<string, string> = {
    'SAUDAÇÃO': 'saudacao', 'NOME DO CONTATO': 'nome', 'CADASTRO DO CLIENTE': 'cadastro', 'ÁUDIO TRANSCRITO': 'audio',
    'COMO FALAR': 'como-falar', 'SOBRE O QUE VOCÊ FALA': 'assunto', 'CATÁLOGO': 'catalogo', 'REGRAS DURAS': 'regras-duras'
  };
  leo.forEach((s, i) => {
    const persona = i === 0; // as 2 linhas de abertura (persona Léo, equipe PlaceFit)
    out.push({
      chave: 'vendedor-' + (persona ? 'persona' : (nomesLeo[s.titulo] || 'secao-' + i)), escopo: 'vendedor', ordem: 10 + i * 10,
      tipo: 'instrucao', ativa: true, motivo: MOTIVO_SEMENTE,
      texto: s.texto.replace(CHEFE_LEO, '')
    });
  });

  // Gerente (dono / revendedor verificado no 8509)
  const ger = secoes(PROMPT_GERENTE, 'Responda só com o texto da mensagem');
  const nomesGer: Record<string, string> = { 'DE QUEM SÃO OS DADOS': 'dados', 'COMO FALAR': 'como-falar', 'ÁUDIO TRANSCRITO': 'audio', 'SOMENTE LEITURA': 'somente-leitura' };
  ger.forEach((s, i) => {
    out.push({
      chave: 'gerente-' + (i === 0 ? 'persona' : (nomesGer[s.titulo] || 'secao-' + i)), escopo: 'gerente', ordem: 110 + i * 10,
      tipo: 'instrucao', ativa: true, motivo: MOTIVO_SEMENTE,
      texto: s.texto.replace(CHEFE_GERENTE, '')
    });
  });

  // Orçamento (interpretador do modo gerente): um item por regra
  const nomesOrc = ['fonte-unica', 'correcao-vale', 'item-nao-some', 'furacao-olimpica', 'par-2-unidades', 'acessorios-uma-vez'];
  REGRAS_ORCAMENTO_FIXAS.trim().split(/\n(?=- )/).forEach((t, i) => {
    out.push({
      chave: 'orcamento-' + (nomesOrc[i] || 'regra-' + i), escopo: 'orcamento', ordem: 210 + i * 10,
      tipo: 'instrucao', ativa: true, motivo: 'Ajustes de orçamento de 12/11/2026 (prompt do interpretador).', texto: t.trim()
    });
  });

  // Travas: o código garante; aparecem para consulta e não entram no prompt
  const travas: Array<[string, Regra['escopo'], string, string]> = [
    ['trava-chaves', 'geral', 'Só responde com RESPONDEDOR_ATIVO ligado, número na allowlist (ou revendedor verificado), botão "Atendente IA" ligado (cliente), teto de respostas por hora (15 cliente / 60 dono) e silêncio de 60 min quando um humano responde.', 'respondedorLeo.ts, travas 1 a 7'],
    ['trava-preco-fabricante', 'geral', 'preco_fabricante nunca vai pro prompt nem pra resposta: o catálogo do respondedor e o orçamento não leem esse campo.', 'catalogoRespondedor.ts / orcamentoGerente.ts'],
    ['trava-links', 'geral', 'Links só em app.placefit.com.br (nunca endereço com "base44").', 'orcamentoGerente.ts painelUrl'],
    ['trava-sem-conteudo', 'vendedor', 'Mensagem sem texto nem áudio (figurinha, reação, mídia) não recebe resposta; nada de "recebi, estou analisando" quando o cliente não disse nada. Boas-vindas do primeiro contato segue igual.', 'respondedorLeo.ts trava 3'],
    ['trava-cria-cliente', 'vendedor', 'Quando a pessoa diz o nome, o Cliente é criado; depois só completa campos vazios, nunca sobrescreve.', 'cadastroCliente.ts'],
    ['trava-gerente-nao-gravou', 'gerente', 'A consulta do gerente nunca diz que gravou/criou nada e nunca manda o dono pro painel por preço ou frete (a frase é trocada).', 'respondedorLeo.ts travarRespostaGerente'],
    ['trava-obvio', 'orcamento', 'Regra do óbvio: o que não foi dito vira a versão padrão, mostrada como suposição.', 'catalogoRespondedor.ts / composicaoOrcamento.ts'],
    ['trava-furacao', 'orcamento', 'Furação olímpica igual no pedido todo (código, além do prompt).', 'composicaoOrcamento.ts regra 2'],
    ['trava-par', 'orcamento', 'Par = 2 unidades no cálculo; preço sempre por unidade.', 'composicaoOrcamento.ts regra 3'],
    ['trava-linha-some', 'orcamento', 'Nenhuma linha do pedido desaparece em silêncio: o que não virou item vira "não cotado" ou pergunta.', 'composicaoOrcamento.ts regra 4'],
    ['trava-sanidade', 'orcamento', 'Checagem de sanidade das quantidades antes de gravar: quantidade que não está no pedido não grava, vira pergunta.', 'orcamentoGerente.ts regra 5'],
    ['trava-salvo-mostrado', 'orcamento', 'O orçamento salvo é relido e tem que ser igual ao mostrado (itens, subtotal, frete, total).', 'orcamentoGerente.ts regra 6'],
    ['trava-opcao-oferecida', 'orcamento', 'Nunca diz que não existe uma opção que ele mesmo já ofereceu.', 'orcamentoGerente.ts regra 7'],
    ['trava-frete', 'orcamento', 'Frete pela tabela do painel, com piso por UF até o peso limite.', 'orcamentoGerente.ts / freteCrm.js'],
    ['trava-nunca-envia', 'orcamento', 'O orçamento do gerente fica "pendente": nunca é enviado ao cliente nem convertido em pedido.', 'orcamentoGerente.ts']
  ];
  travas.forEach(([chave, escopo, texto, onde], i) => out.push({
    chave, escopo, texto, tipo: 'trava', ativa: true, ordem: 500 + i, motivo: 'Garantida pelo código: ' + onde + '. Não pode ser desligada por aqui.'
  }));
  return out;
}
