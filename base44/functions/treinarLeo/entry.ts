// diff sem travas (v1.1)
// ─── Treinar o Léo V1 (só Administrador) ─────────────────────────────────────
// Ações: estado, semear, salvarRegra, alternarRegra, reordenar, apagarRegra, proporRegra,
// aprovarCorrecao, descartarCorrecao, simular, publicar, voltar.
// Nada aqui envia WhatsApp. Publicar e voltar exigem a palavra "publica" digitada pelo dono.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.41';
import { invocarIA } from '../../shared/iaComRetry.ts';
import { ESCOPOS, medir, diffRegras, congelar, regrasDoPrompt, type Regra } from '../../shared/leoRegras.ts';
import { regrasSemente } from '../../shared/leoSemente.ts';
import { simularRodada } from '../../shared/leoSimulacao.ts';

const TEL_8509 = '5537999458509';
const agoraIso = () => new Date().toISOString();
const erro = (msg: string, status = 400) => Response.json({ error: msg }, { status });

async function todasRegras(db: any): Promise<any[]> {
  return (await db.LeoRegra.list('ordem', 500)) || [];
}
async function ultimaPublicacao(db: any) {
  return (await db.LeoPublicacao.list('-versao', 1))?.[0] || null;
}
async function historico(db: any, r: any, acao: string, quem: string) {
  await db.LeoRegraHistorico.create({
    regra_id: r.id, versao: Number(r.versao) || 1, acao, texto: r.texto, escopo: r.escopo, ativa: r.ativa !== false,
    ordem: Number(r.ordem) || 0, motivo: r.motivo || '', alterada_por: quem, alterada_em: agoraIso()
  });
}

/** Checagem simples por IA: a regra contradiz alguma ativa que vale no mesmo prompt? */
async function checarContradicao(base44: any, regra: any, regras: any[]) {
  const alvos = regra.escopo === 'geral' ? ['vendedor', 'gerente'] : [regra.escopo];
  const outras = regras.filter((r) => r.id !== regra.id && r.ativa !== false &&
    (alvos.includes(r.escopo) || (r.escopo === 'geral' && regra.escopo !== 'orcamento')));
  if (!outras.length) return null;
  const lista = outras.map((r, i) => `[${i + 1}] (${r.escopo}${r.tipo === 'trava' ? ', trava de código' : ''}) ${String(r.texto).replace(/\s+/g, ' ').slice(0, 500)}`).join('\n');
  try {
    const ai: any = await invocarIA(base44, {
      prompt: 'Você revisa as regras de um atendente automático de WhatsApp. Contradição = as duas regras não podem ser ' +
        'cumpridas ao mesmo tempo na mesma situação. Repetição, detalhe a mais ou exceção explícita NÃO é contradição.\n\n' +
        `REGRA NOVA (${regra.escopo}): ${regra.texto}\n\nREGRAS ATIVAS:\n${lista}\n\nA regra nova contradiz alguma das ativas?`,
      response_json_schema: {
        type: 'object',
        properties: { contradiz: { type: 'boolean' }, numeros: { type: 'array', items: { type: 'number' } }, explicacao: { type: 'string' } },
        required: ['contradiz', 'numeros', 'explicacao']
      }
    });
    const o = typeof ai === 'string' ? JSON.parse(ai) : ai;
    if (!o?.contradiz) return null;
    const com = (o.numeros || []).map((n: number) => outras[n - 1]).filter(Boolean);
    return { explicacao: String(o.explicacao || ''), regras: com.map((r: any) => ({ id: r.id, escopo: r.escopo, texto: String(r.texto).slice(0, 300) })) };
  } catch (e) {
    console.error('[TREINAR_LEO] checagem de contradição falhou', e);
    return { explicacao: 'Não consegui checar contradição agora (falha da IA). A regra foi salva.', regras: [], falhou: true };
  }
}

export default async function (req: Request): Promise<Response> {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e: any) => (e?.status === 401 ? null : Promise.reject(e)));
    if (!user) return erro('Faça login.', 401);
    if (user.role !== 'admin') return erro('Só Administrador.', 403);
    const db = base44.asServiceRole.entities;
    const quem = user.email || user.full_name || user.id;
    const body: any = await req.json().catch(() => ({}));
    const acao = String(body?.acao || '');

    if (acao === 'estado') {
      const [regras, pub, pubs, pendentes] = await Promise.all([
        todasRegras(db), ultimaPublicacao(db), db.LeoPublicacao.list('-versao', 30),
        db.LeoCorrecao.filter({ status: 'pendente' }, '-created_date', 200)
      ]);
      const rascunho = congelar(regras);
      return Response.json({
        regras,
        publicada: pub ? { versao: pub.versao, publicada_em: pub.publicada_em, publicada_por: pub.publicada_por } : null,
        medidas: medir(rascunho),
        medidasPublicadas: pub ? medir(pub.regras || []) : null,
        diff: diffRegras(pub ? pub.regras : null, rascunho),
        publicacoes: (pubs || []).map((p: any) => ({ id: p.id, versao: p.versao, publicada_em: p.publicada_em, publicada_por: p.publicada_por, origem: p.origem, volta_de: p.volta_de, diff: p.diff, total: (p.regras || []).filter((r: any) => r.ativa !== false && r.tipo !== 'trava').length })),
        pendentes: (pendentes || []).length
      });
    }

    if (acao === 'semear') {
      const existentes = await todasRegras(db);
      const chaves = new Set(existentes.map((r) => r.chave).filter(Boolean));
      const novas = regrasSemente().filter((r) => !chaves.has(r.chave));
      for (const r of novas) {
        const c = await db.LeoRegra.create({ ...r, criada_em: agoraIso(), criada_por: 'semente V1', versao: 1 });
        await historico(db, c, 'criada', 'semente V1');
      }
      return Response.json({ criadas: novas.length });
    }

    if (acao === 'salvarRegra') {
      const r = body.regra || {};
      const texto = String(r.texto || '').trim();
      if (!texto) return erro('A regra precisa de texto.');
      if (!ESCOPOS.includes(r.escopo)) return erro('Escopo inválido.');
      let salva: any;
      if (r.id) {
        const atual = await db.LeoRegra.get(r.id).catch((e: any) => (e?.status === 404 ? null : Promise.reject(e)));
        if (!atual) return erro('Regra não encontrada.', 404);
        if (atual.tipo === 'trava') return erro('Trava de código não se edita por aqui.');
        await historico(db, atual, 'editada', quem);
        salva = await db.LeoRegra.update(atual.id, { texto, escopo: r.escopo, motivo: String(r.motivo || ''), versao: (Number(atual.versao) || 1) + 1 });
        salva = { ...atual, ...salva, texto, escopo: r.escopo };
      } else {
        const regras = await todasRegras(db);
        const ordem = Math.max(0, ...regras.filter((x) => x.tipo !== 'trava').map((x) => Number(x.ordem) || 0)) + 10;
        salva = await db.LeoRegra.create({
          texto, escopo: r.escopo, motivo: String(r.motivo || ''), tipo: 'instrucao', ativa: true, ordem,
          criada_em: agoraIso(), criada_por: quem, versao: 1, correcao_id: r.correcao_id || ''
        });
        await historico(db, salva, 'criada', quem);
      }
      const contradicao = await checarContradicao(base44, salva, await todasRegras(db));
      return Response.json({ regra: salva, contradicao });
    }

    if (acao === 'alternarRegra') {
      const atual = await db.LeoRegra.get(body.id).catch((e: any) => (e?.status === 404 ? null : Promise.reject(e)));
      if (!atual) return erro('Regra não encontrada.', 404);
      if (atual.tipo === 'trava') return erro('Trava de código não se desliga por aqui.');
      const ativa = Boolean(body.ativa);
      await historico(db, atual, ativa ? 'ligada' : 'desligada', quem);
      await db.LeoRegra.update(atual.id, { ativa, versao: (Number(atual.versao) || 1) + 1 });
      return Response.json({ ok: true });
    }

    if (acao === 'reordenar') {
      // { ordens: { <id>: <nova ordem> } } — só as regras que mudaram de lugar
      const ordens: Record<string, number> = body.ordens && typeof body.ordens === 'object' ? body.ordens : {};
      const regras = await todasRegras(db);
      const porId = Object.fromEntries(regras.map((r) => [r.id, r]));
      for (const [id, valor] of Object.entries(ordens)) {
        const r = porId[id];
        const ordem = Number(valor);
        if (!r || r.tipo === 'trava' || !Number.isFinite(ordem) || Number(r.ordem) === ordem) continue;
        await historico(db, r, 'reordenada', quem);
        await db.LeoRegra.update(r.id, { ordem, versao: (Number(r.versao) || 1) + 1 });
      }
      return Response.json({ ok: true });
    }

    if (acao === 'apagarRegra') {
      const atual = await db.LeoRegra.get(body.id).catch((e: any) => (e?.status === 404 ? null : Promise.reject(e)));
      if (!atual) return erro('Regra não encontrada.', 404);
      if (atual.tipo === 'trava') return erro('Trava de código não se apaga.');
      await historico(db, atual, 'apagada', quem);
      await db.LeoRegra.delete(atual.id);
      return Response.json({ ok: true });
    }

    if (acao === 'proporRegra') {
      const c = await db.LeoCorrecao.get(body.correcao_id).catch((e: any) => (e?.status === 404 ? null : Promise.reject(e)));
      if (!c) return erro('Correção não encontrada.', 404);
      const regras = regrasDoPrompt(congelar(await todasRegras(db)), c.escopo === 'geral' ? 'vendedor' : c.escopo);
      const ai: any = await invocarIA(base44, {
        prompt: 'O dono corrigiu uma resposta do Léo, atendente automático do WhatsApp do PlaceFit.\n\n' +
          `CONVERSA ANTES DA RESPOSTA:\n${c.contexto || '(sem contexto)'}\n\nRESPOSTA DO LÉO:\n${c.resposta_original}\n\n` +
          `COMO DEVERIA SER (palavras do dono):\n${c.resposta_certa}\n\n` +
          `REGRAS ATUAIS DO LÉO (${c.escopo}):\n${regras.map((r) => '- ' + String(r.texto).replace(/\s+/g, ' ').slice(0, 300)).join('\n')}\n\n` +
          'Proponha UMA regra nova para o Léo acertar casos parecidos: curta (até 3 linhas, começando com "- "), no tom das regras ' +
          'atuais, sem nome, telefone, CNPJ ou valor deste caso. Se a correção for específica demais para virar regra, proponha um ' +
          'EXEMPLO ("- Exemplo: quando ..., responda como: ..."). No motivo, diga em uma frase o erro que a regra evita e, se alguma ' +
          'regra atual já cobria o caso, qual.',
        response_json_schema: {
          type: 'object',
          properties: { tipo: { type: 'string', enum: ['regra', 'exemplo'] }, texto: { type: 'string' }, motivo: { type: 'string' } },
          required: ['tipo', 'texto', 'motivo']
        }
      });
      const o = typeof ai === 'string' ? JSON.parse(ai) : ai;
      await db.LeoCorrecao.update(c.id, { proposta_tipo: o?.tipo === 'exemplo' ? 'exemplo' : 'regra', proposta_texto: String(o?.texto || '').trim(), proposta_motivo: String(o?.motivo || '').trim() });
      return Response.json({ proposta: o });
    }

    if (acao === 'aprovarCorrecao') {
      const c = await db.LeoCorrecao.get(body.correcao_id).catch((e: any) => (e?.status === 404 ? null : Promise.reject(e)));
      if (!c) return erro('Correção não encontrada.', 404);
      if (c.status !== 'pendente') return erro('Essa correção já foi decidida.');
      const texto = String(body.texto ?? c.proposta_texto ?? '').trim();
      const escopo = ESCOPOS.includes(body.escopo) ? body.escopo : c.escopo;
      if (!texto) return erro('Sem texto de regra para aprovar.');
      const regras = await todasRegras(db);
      const ordem = Math.max(0, ...regras.filter((x) => x.tipo !== 'trava').map((x) => Number(x.ordem) || 0)) + 10;
      const r = await db.LeoRegra.create({
        texto, escopo, tipo: 'instrucao', ativa: true, ordem, versao: 1, correcao_id: c.id,
        motivo: c.proposta_motivo || 'Veio de uma correção no CRM.', criada_em: agoraIso(), criada_por: quem
      });
      await historico(db, r, 'criada', quem);
      await db.LeoCorrecao.update(c.id, { status: 'aprovada', regra_id: r.id, decidida_em: agoraIso() });
      const contradicao = await checarContradicao(base44, r, await todasRegras(db));
      return Response.json({ regra: r, contradicao });
    }

    if (acao === 'descartarCorrecao') {
      await db.LeoCorrecao.update(body.correcao_id, { status: 'descartada', decidida_em: agoraIso() });
      return Response.json({ ok: true });
    }

    if (acao === 'simular') {
      const modo = body.modo === 'gerente' ? 'gerente' : 'cliente';
      const mensagens = (Array.isArray(body.mensagens) ? body.mensagens : [])
        .map((m: any) => ({ de: m?.de === 'leo' ? 'leo' : 'pessoa', texto: String(m?.texto ?? '').slice(0, 4000) })).slice(-30);
      if (!mensagens.length || mensagens.at(-1).de !== 'pessoa') return erro('A última mensagem tem que ser da pessoa.');
      const con = (await db.whatsapp_connections.filter({ display_phone: TEL_8509 }, '-created_date', 1))?.[0];
      if (!con?.tenant_id) return erro('Não achei a conexão do 8509.', 404);
      const regras = congelar(await todasRegras(db)); // rascunho (inclui o que já está publicado)
      const ownerPhone = String(Deno.env.get('OWNER_PHONE') || '').replace(/\D/g, '') || TEL_8509;
      const r = await simularRodada(base44, { modo, mensagens, estado: body.estado || {}, regras, tenantId: con.tenant_id, ownerPhone });
      return Response.json({ ...r, simulacao: true });
    }

    if (acao === 'publicar') {
      if (String(body.confirmacao || '').trim().toLowerCase() !== 'publica') return erro('Para publicar, digite "publica".');
      const [regras, pub] = await Promise.all([todasRegras(db), ultimaPublicacao(db)]);
      const rascunho = congelar(regras);
      const diff = diffRegras(pub ? pub.regras : null, rascunho);
      if (!diff.length) return erro('Nada mudou desde a última publicação.', 409);
      const nova = await db.LeoPublicacao.create({
        versao: (Number(pub?.versao) || 0) + 1, regras: rascunho, diff: diff.join('\n'), origem: 'publicacao',
        publicada_por: quem, publicada_em: agoraIso()
      });
      return Response.json({ versao: nova.versao, diff });
    }

    if (acao === 'voltar') {
      if (String(body.confirmacao || '').trim().toLowerCase() !== 'publica') return erro('Para voltar uma versão, digite "publica".');
      const alvo = (await db.LeoPublicacao.filter({ versao: Number(body.versao) }, '-created_date', 1))?.[0];
      if (!alvo) return erro('Versão não encontrada.', 404);
      const [regras, pub] = await Promise.all([todasRegras(db), ultimaPublicacao(db)]);
      const snap: Regra[] = alvo.regras || [];
      // O rascunho volta a ser igual à versão escolhida (cada mudança vai para o histórico)
      const porChave = new Map(regras.map((r) => [r.chave || r.id, r]));
      for (const s of snap) {
        const atual = porChave.get(s.chave || s.id || '');
        const campos = { texto: s.texto, escopo: s.escopo, ativa: s.ativa !== false, ordem: Number(s.ordem) || 0, motivo: s.motivo || '' };
        if (atual) {
          const igual = atual.texto === campos.texto && atual.escopo === campos.escopo && (atual.ativa !== false) === campos.ativa && Number(atual.ordem) === campos.ordem;
          if (!igual) {
            await historico(db, atual, 'restaurada', quem);
            await db.LeoRegra.update(atual.id, { ...campos, versao: (Number(atual.versao) || 1) + 1 });
          }
          porChave.delete(s.chave || s.id || '');
        } else {
          const c = await db.LeoRegra.create({ ...campos, chave: s.chave || s.id, tipo: s.tipo || 'instrucao', versao: 1, criada_em: agoraIso(), criada_por: quem });
          await historico(db, c, 'restaurada', quem);
        }
      }
      for (const sobra of porChave.values()) {
        if (sobra.ativa !== false && sobra.tipo !== 'trava') {
          await historico(db, sobra, 'desligada', quem);
          await db.LeoRegra.update(sobra.id, { ativa: false, versao: (Number(sobra.versao) || 1) + 1 });
        }
      }
      const nova = await db.LeoPublicacao.create({
        versao: (Number(pub?.versao) || 0) + 1, regras: snap, origem: 'volta', volta_de: alvo.versao,
        diff: `Volta para a versão ${alvo.versao}.\n` + diffRegras(pub ? pub.regras : null, snap).join('\n'),
        publicada_por: quem, publicada_em: agoraIso()
      });
      return Response.json({ versao: nova.versao });
    }

    return erro('Ação desconhecida.');
  } catch (error: any) {
    console.error('[TREINAR_LEO] erro', error);
    return Response.json({ error: String(error?.message || error) }, { status: 500 });
  }
}
