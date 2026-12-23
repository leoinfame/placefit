// ─── Funil automático do CRM WhatsApp ────────────────────────────────────────
// Fonte única da ordem do funil e das passagens que o sistema faz sozinho.
// Regra geral: a etapa só anda para frente e nunca volta; a troca manual no
// painel sempre vale e "perdido" só sai da mão de quem atende.
//
// Ordem: aguardando_automatica < novo < atendimento < orcamento < aguardando_resposta < negociacao < ganho
// Regra do Sr. Leo (16/12/2026):
// - contato chegou e só recebeu a auto resposta        → aguardando_automatica (22/12/2026:
//   etapa própria, logo antes de "Novo contato"; o "oi" que disparou a resposta não conta)
// - cliente RESPONDEU depois da auto resposta (algo     → atendimento
//   além de "ok/obrigado"), ou respondemos pelo painel
// - cliente passou dados + lista de produtos            → orcamento (vendedorLead.ts)
// - orçamento feito                                     → negociacao
// - pedido virou venda / pago                           → ganho, exibido como "Em operação"
// A auto resposta e o robô NÃO tiram o lead de novo (antes tiravam: todo mundo ia para atendimento).
// Nada aqui envia mensagem: só lê e grava a etapa da conversa.

export const ORDEM_FUNIL = ['aguardando_automatica', 'novo', 'atendimento', 'orcamento', 'aguardando_resposta', 'negociacao', 'ganho'];

export const ETAPA_AGUARDANDO_RESPOSTA = 'aguardando_resposta';
export const ETAPA_AGUARDANDO_AUTOMATICA = 'aguardando_automatica';

const posicao = (etapa: string) => ORDEM_FUNIL.indexOf(String(etapa || 'novo'));
const acabada = (etapa: string) => etapa === 'perdido';

/** Etapa nova se o funil avança, ou '' quando a conversa fica como está. */
export function avancarPara(etapaAtual: string, alvo: string) {
  const atual = String(etapaAtual || 'novo');
  if (!alvo || atual === alvo) return '';
  if (acabada(atual)) return '';
  const de = posicao(atual);
  const para = posicao(alvo);
  if (de < 0 || para < 0 || para <= de) return '';
  return alvo;
}

/** Grava a etapa nova. Devolve true quando mudou. Nunca lança. */
async function gravar(entities: any, conversa: any, alvo: string) {
  const nova = avancarPara(conversa?.etapa, alvo);
  if (!nova || !conversa?.id) return false;
  try {
    await entities.CRMConversa.update(conversa.id, { etapa: nova });
    conversa.etapa = nova;
    return true;
  } catch (e) {
    console.error('[FUNIL] não consegui gravar a etapa', nova, e);
    return false;
  }
}

/** Nós respondemos à mão (dono pelo painel). O robô e a auto resposta não chamam isto. */
export async function respostaNossa(entities: any, conversa: any) {
  return gravar(entities, conversa, 'atendimento');
}

/** Mesma regra, quando quem chamou só tem o id da conversa em mãos. */
export async function respostaNossaPorId(entities: any, conversaId: string) {
  try {
    if (!conversaId) return false;
    const conversa = await entities.CRMConversa.get(conversaId);
    return await respostaNossa(entities, conversa);
  } catch (e) {
    console.error('[FUNIL] não consegui ler a conversa para marcar atendimento', conversaId, e);
    return false;
  }
}

/**
 * 22/12/2026: contato que acabou de receber a resposta automática de primeiro atendimento.
 * Fica em "Aguardando resposta à automática" (antes de "Novo contato") enquanto o cliente
 * não manda outra mensagem. Só sai de "novo" e só quando o envio foi aceito pelo canal
 * (status "enviada" ou posterior) — envio pendente ou com falha não muda a etapa.
 */
export async function marcarAguardandoAutomatica(entities: any, conversa: any, info: { enviado?: boolean } = {}) {
  if (!info.enviado || !conversa?.id) return false;
  // A etapa gravada é a fonte da verdade: o vendedor pode ter movido a conversa (ex.: orçamento)
  // depois que o webhook leu o registro. Só sai de "novo" — nunca puxa de volta uma etapa à frente.
  let atual = String(conversa?.etapa || 'novo');
  try {
    const lida = await entities?.CRMConversa?.get?.(conversa.id);
    if (lida?.etapa) atual = String(lida.etapa);
  } catch (e) {
    console.error('[FUNIL] não consegui reler a conversa para marcar aguardando resposta à automática', e);
  }
  if (atual !== 'novo') return false;
  try {
    await entities.CRMConversa.update(conversa.id, { etapa: ETAPA_AGUARDANDO_AUTOMATICA });
    conversa.etapa = ETAPA_AGUARDANDO_AUTOMATICA;
    return true;
  } catch (e) {
    console.error('[FUNIL] não consegui marcar aguardando resposta à automática', e);
    return false;
  }
}

/**
 * O cliente mandou mensagem.
 * - em "aguardando_automatica": a primeira mensagem nova e válida dele depois da resposta
 *   automática volta para "Novo contato" (sem disparar mensagem nem orçamento).
 * - em "novo": se já mandamos algo antes (a auto resposta) e a mensagem não é só cortesia,
 *   ele respondeu de verdade → atendimento. A 1ª mensagem (antes da auto resposta) não move.
 * - esperando resposta do orçamento (conversas antigas) → negociação.
 * `jaRespondemos` diz se a conversa já tem mensagem nossa; `cortesia` se o texto é só "ok/obrigado";
 * `util` = mensagem com conteúdo legível (reação/mídia/vazio não conta como resposta).
 */
export async function respostaDoCliente(entities: any, conversa: any, info: { jaRespondemos?: boolean; cortesia?: boolean; util?: boolean } = {}) {
  const atual = String(conversa?.etapa || 'novo');
  if (atual === ETAPA_AGUARDANDO_AUTOMATICA) {
    if (info.util === false) return false;
    return gravar(entities, conversa, 'novo');
  }
  if (atual === 'novo') {
    if (!info.jaRespondemos || info.cortesia) return false;
    return gravar(entities, conversa, 'atendimento');
  }
  // "orcamento" agora quer dizer "falta fazer o orçamento": mensagem do cliente ali não pula etapa.
  if (atual !== ETAPA_AGUARDANDO_RESPOSTA) return false;
  return gravar(entities, conversa, 'negociacao');
}

/** Cliente passou os dados e a lista do que quer comprar: falta fazer o orçamento. */
export async function pediuOrcamento(entities: any, conversa: any) {
  return gravar(entities, conversa, 'orcamento');
}

/** Orçamento feito para o cliente → negociação (regra de 16/12/2026). */
export async function orcamentoCriado(entities: any, conversa: any) {
  return gravar(entities, conversa, 'negociacao');
}

/**
 * Orçamento criado envia o PDF na mesma hora: a conversa entra em orçamento e já
 * fica em "aguardando resposta" só pelo id (usado por quem acabou de gravar o orçamento).
 */
export async function orcamentoCriadoPorId(entities: any, conversaId: string) {
  try {
    if (!conversaId) return false;
    const conversa = await entities.CRMConversa.get(conversaId);
    return await orcamentoCriado(entities, conversa);
  } catch (e) {
    console.error('[FUNIL] não consegui marcar o orçamento na conversa', conversaId, e);
    return false;
  }
}