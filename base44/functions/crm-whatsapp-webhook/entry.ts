import { createClientFromRequest } from "npm:@base44/sdk";
import { identificar, meusIdsDoCorpo, resolverLidNoWaha, ignorado } from "../../shared/identidadeWaha.ts";
import { conversaDoContato, garantirCliente, textoBoasVindas, atendenteDaConta } from "../../shared/conversaWaha.ts";
import { nomeNaAgenda } from "../../shared/nomeAgendaWaha.ts";
import { respostaDoCliente, marcarAguardandoAutomatica } from "../../shared/funilAutomatico.ts";
import { base64 } from "../../shared/tabelaAtacado.ts";
import { itensSuaTabela, htmlSuaTabela, imprimirPdf } from "../../shared/tabelaPdf.ts";
import { linkDaTabela } from "../../shared/linkTabela.ts";
import { atenderLead } from "../../shared/vendedorLead.ts";
import { conteudoUtil, soCortesia, querComprar, quandoMs } from "../../shared/gatilhoLead.ts";
import { invocarIA } from "../../shared/iaComRetry.ts";
import { atendimentoManual } from "../../shared/botPausa.ts";
import { notificar } from "../../shared/monitorCrm.ts";
import { timestampDaMensagem, ehHistorico, idDoPayload, decideBoasVindas, respostaDeErro, MINUTOS_REENTREGA, idDoEnvioWaha, idsParaDedup } from "../../shared/protecaoReentrega.ts";
import { empresaDoRevendedor, conversaDoAssistente, atenderAssistenteRevendedor, MSG_REVENDEDOR_HUMANO, MSG_REVENDEDOR_TEXTO } from "../../shared/assistenteRevendedor.ts";

// ─── Webhook do CRM WhatsApp (WAHA) ───────────────────────────────────────────
// Recebe os eventos do servidor WAHA. Assina apenas "message.any", que entrega
// tanto o que o cliente manda quanto o que o dono responde pelo próprio celular
// — é isso que permite organizar os leads sem atrapalhar o uso normal do
// WhatsApp. Assinar "message" junto duplicaria as recebidas.

const onlyDigits = (value: string) => String(value || "").replace(/\D/g, "");

const env = (nome: string) => String(Deno.env.get(nome) || "").trim();

/** Mesma regra da function crm-whatsapp: a sessão carrega o id do dono. */
const sessionDoUsuario = (id: string) =>
  "u" + String(id || "").replace(/[^A-Za-z0-9]/g, "").slice(-24);

// Item 006: sessao propria por conta; "default" nunca identifica revendedor.
const sessionDe = (owner: any) => {
  const custom = String(owner.whatsapp_waha_session || "").trim();
  return custom && custom.toLowerCase() !== "default" ? custom : sessionDoUsuario(owner.id);
};

/** Servidor do app (variável de ambiente) com o campo do usuário como escape. */
// Item 006: servidor so pelo secret do app (nada do cadastro do usuario).
const baseUrlDe = (_owner: any) => env("WAHA_URL").replace(/\/+$/, "");
const isGroup = (chatId: string) => String(chatId || "").endsWith("@g.us");
const isBroadcast = (chatId: string) => String(chatId || "").includes("broadcast");

/** Janela em que uma resposta humana suspende o atendente automático. */
const HUMAN_TAKEOVER_MINUTES = 60;

const ACK_TO_STATUS: Record<string, string> = {
  "-1": "erro",
  "0": "pendente",
  "1": "enviada",
  "2": "entregue",
  "3": "lida",
  "4": "lida"
};

/** Valida a assinatura HMAC-SHA512 que o WAHA envia em X-Webhook-Hmac. */
async function hmacValid(rawBody: string, key: string, provided: string) {
  try {
    const encoder = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      encoder.encode(key),
      { name: "HMAC", hash: "SHA-512" },
      false,
      ["sign"]
    );
    const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(rawBody));
    const expected = Array.from(new Uint8Array(signature))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    return expected === String(provided || "").trim().toLowerCase();
  } catch (error) {
    console.error("[CRM_WEBHOOK] Falha ao validar HMAC", error);
    return false;
  }
}

async function sendText(owner: any, chatId: string, text: string) {
  const baseUrl = baseUrlDe(owner);
  const apiKey = env("WAHA_API_KEY");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["X-Api-Key"] = apiKey;
  const response = await fetch(baseUrl + "/api/sendText", {
    method: "POST",
    headers,
    body: JSON.stringify({
      session: sessionDe(owner),
      chatId,
      text
    })
  });
  const data = await response.json().catch(() => null);
  return {
    ok: response.ok,
    id: idDoEnvioWaha(data),
    error: response.ok ? "" : (data?.message || data?.error || "Falha no envio automático")
  };
}

/** 22/12/2026: mídia (foto do catálogo ou ilustração) com legenda. incerto = sem resposta do WAHA (não reenviar às cegas). */
async function sendImage(owner: any, chatId: string, bytes: Uint8Array, filename: string, caption: string) {
  const apiKey = env("WAHA_API_KEY");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["X-Api-Key"] = apiKey;
  const mimetype = bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png"
    : bytes[0] === 0x52 && bytes[1] === 0x49 ? "image/webp" : "image/jpeg";
  let response: Response;
  try {
    response = await fetch(baseUrlDe(owner) + "/api/sendFile", {
      method: "POST",
      headers,
      body: JSON.stringify({
        session: sessionDe(owner),
        chatId,
        file: { mimetype, filename, data: base64(bytes) },
        caption
      })
    });
  } catch (e) {
    return { ok: false, id: "", error: String((e as any)?.message || e), incerto: true };
  }
  const data = await response.json().catch(() => null);
  return {
    ok: response.ok,
    id: idDoEnvioWaha(data),
    error: response.ok ? "" : String(data?.message || data?.error || ("HTTP " + response.status)),
    incerto: false
  };
}

/** Item 022f: envia um PDF (base64) com legenda pelo WAHA. */
async function sendPdf(owner: any, chatId: string, bytes: Uint8Array, filename: string, caption: string) {
  const apiKey = env("WAHA_API_KEY");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["X-Api-Key"] = apiKey;
  let response: Response;
  try {
    response = await fetch(baseUrlDe(owner) + "/api/sendFile", {
      method: "POST",
      headers,
      body: JSON.stringify({
        session: sessionDe(owner),
        chatId,
        file: { mimetype: "application/pdf", filename, data: base64(bytes) },
        caption
      })
    });
  } catch (e) {
    // Sem resposta do WAHA: o PDF pode ou não ter saído → incerto (não reenviar às cegas).
    return { ok: false, id: "", error: String((e as any)?.message || e), incerto: true };
  }
  const data = await response.json().catch(() => null);
  return {
    ok: response.ok,
    id: idDoEnvioWaha(data),
    error: response.ok ? "" : String(data?.message || data?.error || ("HTTP " + response.status)),
    incerto: false
  };
}

Deno.serve(async (req) => {
  const base44 = createClientFromRequest(req);

  try {
    // Handshake no formato da Meta — mantido para as URLs já cadastradas
    // continuarem validando.
    if (req.method === "GET") {
      const url = new URL(req.url);
      const mode = url.searchParams.get("hub.mode");
      const token = url.searchParams.get("hub.verify_token");
      const challenge = url.searchParams.get("hub.challenge") || "";
      if (mode !== "subscribe" || !token) return new Response("Forbidden", { status: 403 });

      const envToken = Deno.env.get("WPP_VERIFY");
      if (envToken && token === envToken) return new Response(challenge);
      const users = await base44.asServiceRole.entities.User.list();
      const valid = (users || []).some(
        (user: any) => user.whatsapp_webhook_token && user.whatsapp_webhook_token === token
      );
      return valid ? new Response(challenge) : new Response("Forbidden", { status: 403 });
    }

    if (req.method !== "POST") return new Response("ok");

    // Corpo lido cru: o HMAC é calculado sobre os bytes originais.
    const rawBody = await req.text();
    let body: any = null;
    try { body = JSON.parse(rawBody); } catch { return new Response("ok"); }

    const event = String(body?.event || "");
    const sessionName = String(body?.session || "");
    const payload = body?.payload || {};
    if (!event || !sessionName) return new Response("ok");

    const users = await base44.asServiceRole.entities.User.list();
    // A sessão pode vir do nome derivado do id (padrão) ou de um nome próprio
    // que o usuário tenha configurado à mão.
    const owner = (users || []).find((user: any) => sessionDe(user) === sessionName);
    if (!owner) {
      console.log("[CRM_WEBHOOK] Conta não encontrada para a sessão", sessionName);
      return new Response("ok");
    }

    const hmacKey = env("WAHA_HMAC_KEY");
    if (hmacKey) {
      const provided = req.headers.get("x-webhook-hmac") || "";
      if (!(await hmacValid(rawBody, hmacKey, provided))) {
        console.warn("[CRM_WEBHOOK] Assinatura HMAC inválida na sessão", sessionName);
        return new Response("Forbidden", { status: 403 });
      }
    }

    // ── Confirmação de entrega/leitura ───────────────────────────────────────
    if (event === "message.ack") {
      const messageId = String(payload?.id?._serialized || payload?.id || "");
      if (!messageId) return new Response("ok");
      const mapped = ACK_TO_STATUS[String(payload?.ack)];
      if (!mapped) return new Response("ok");
      const rows = await base44.asServiceRole.entities.CRMMensagem.filter({ meta_message_id: { $in: idsParaDedup(messageId) } });
      for (const row of rows || []) {
        await base44.asServiceRole.entities.CRMMensagem.update(row.id, { status: mapped });
      }
      return new Response("ok");
    }

    if (event === "session.status") {
      console.log("[CRM_WEBHOOK] Sessão", sessionName, "→", payload?.status);
      return new Response("ok");
    }

    if (event !== "message.any" && event !== "message") return new Response("ok");

    // ── Mensagem ─────────────────────────────────────────────────────────────
    const fromMe = Boolean(payload?.fromMe);
    const db = base44.asServiceRole.entities;

    // Item 022: identidade do contato. Grupo, status, canal, self-chat e ignorados não entram;
    // LID nunca vira telefone; nome só do perfil de quem mandou.
    const meusIds = [...meusIdsDoCorpo(body), onlyDigits(owner.whatsapp || "")].filter((x) => x.length >= 10);
    const extrasIgnorados = env("CRM_IGNORAR_NUMEROS").split(",").map(onlyDigits).filter(Boolean);
    const ident: any = identificar(payload, meusIds, extrasIgnorados);
    if (ident.ignorar) {
      if (ident.ignorar === "sem_contato" || ident.ignorar === "jid_desconhecido") {
        // Diagnóstico sem conteúdo: só os nomes dos campos, para entender o formato do evento
        console.log("[CRM_WEBHOOK] evento sem contato reconhecível", ident.ignorar, "fromMe=" + fromMe,
          "campos=" + Object.keys(payload || {}).join(","), "key=" + Object.keys(payload?._data?.key || {}).join(","));
      }
      return new Response("ok");
    }
    if (ident.lid && !ident.telefone) {
      ident.telefone = await resolverLidNoWaha(baseUrlDe(owner), env("WAHA_API_KEY"), sessionName, ident.chatId);
      if (ident.telefone && ignorado(ident.telefone, extrasIgnorados)) return new Response("ok");
      if (ident.telefone && meusIds.includes(ident.telefone)) return new Response("ok");
    }
    const counterpartChatId = ident.chatId;

    const recebidoEm = Date.now();
    const messageId = idDoPayload(payload);
    const enviadaEm = timestampDaMensagem(payload);
    // Item 030 (17/11/2026): reentrega de backlog após reconexão e mensagem importada
    // são histórico. Gravam normalmente (mensagem + cliente), mas nunca disparam
    // boas-vindas, vendedor automático nem mudança de etapa do funil.
    const minutosHistorico = Number(env("CRM_HISTORICO_MINUTOS")) > 0 ? Number(env("CRM_HISTORICO_MINUTOS")) : MINUTOS_REENTREGA;
    const historico = ehHistorico(enviadaEm, recebidoEm, minutosHistorico);
    // Chave gravada na mensagem: telefone real, ou o LID quando o contato não foi identificado
    const phone = ident.telefone || ident.lid;
    const messageText = String(payload?.body || "") || (payload?.hasMedia ? "[Mídia]" : "[Mensagem não textual]");
    const now = new Date().toISOString();

    // ── Revendedor verificado no WhatsApp do CRM (22/12/2026) ────────────────
    // Quem tem vínculo VERIFICADO (o mesmo do modo gerente do 8509) recebe o assistente da
    // PRÓPRIA empresa — nunca pelos dados digitados na conversa (CNPJ, nome, encaminhada).
    // A conversa fica na conta da empresa (isolamento), fora do funil; a resposta sai pelo
    // mesmo número/sessão. Vínculo ambíguo ou sem empresa de revenda → atendimento humano.
    if (!fromMe && ident.telefone && baseUrlDe(owner)) {
      const empresaRev = await empresaDoRevendedor(base44, ident.telefone).catch((e) => {
        console.error("[CRM_WEBHOOK] vínculo do revendedor falhou", e);
        return null;
      });
      if (empresaRev && empresaRev.motivo !== "sem_vinculo") {
        const destinoRev = `${ident.telefone}@c.us`;
        if (!empresaRev.ok) {
          const conv = await conversaDoContato(db, owner.id, ident, false, messageText, now, async () => "");
          if (messageId) {
            const ja = await db.CRMMensagem.filter({ owner_id: owner.id, meta_message_id: { $in: idsParaDedup(messageId) } }, "-created_date", 1);
            if (ja?.length) return new Response("ok");
          }
          await db.CRMMensagem.create({
            owner_id: owner.id, conversa_id: conv.id, telefone: ident.telefone, direcao: "recebida",
            tipo: payload?.hasMedia ? "imagem" : "texto", conteudo: messageText, status: "recebida",
            meta_message_id: messageId, origem: historico ? "history" : "waha"
          });
          await db.CRMAlerta.create({
            owner_id: owner.id, tipo: "duvida", gravidade: "grave", status: "aberto", whatsapp_status: "", conversa_id: conv.id,
            chave: `revendedor_ambiguo:${ident.telefone}`.slice(0, 180),
            titulo: `Revendedor pedindo acesso: ${ident.nome || ident.telefone}`.slice(0, 200),
            detalhe: empresaRev.motivo === "ambigua"
              ? `Vínculo verificado com mais de uma empresa: ${(empresaRev.opcoes || []).map((o: any) => o.nome).join(" / ")}. Nada foi aberto.`
              : "Vínculo verificado, mas sem empresa de revenda confirmada. Nada foi aberto."
          });
          if (!historico) {
            const envio = await sendText(owner, destinoRev, MSG_REVENDEDOR_HUMANO);
            await db.CRMMensagem.create({
              owner_id: owner.id, conversa_id: conv.id, telefone: ident.telefone, direcao: "enviada", tipo: "texto",
              conteudo: MSG_REVENDEDOR_HUMANO, status: envio.ok ? "enviada" : "erro", meta_message_id: envio.id || "",
              erro: envio.error || "", origem: "sistema"
            });
          }
          return new Response("ok");
        }
        const tenant = empresaRev.tenant;
        const conversaRev = await conversaDoAssistente(db, tenant, ident.telefone, ident.nome || empresaRev.conta?.full_name || "", now);
        if (messageId) {
          const ja = await db.CRMMensagem.filter({ owner_id: tenant, meta_message_id: { $in: idsParaDedup(messageId) } }, "-created_date", 1);
          if (ja?.length) {
            console.log("[CRM_WEBHOOK] evento do revendedor já processado, ignorado", messageId);
            return new Response("ok");
          }
        }
        const gravadaRev = await db.CRMMensagem.create({
          owner_id: tenant, conversa_id: conversaRev.id, telefone: ident.telefone, direcao: "recebida",
          tipo: payload?.hasMedia ? "imagem" : "texto", conteudo: messageText, status: "recebida",
          meta_message_id: messageId, origem: historico ? "history" : "waha",
          ...(enviadaEm ? { enviada_em: new Date(enviadaEm).toISOString() } : {})
        });
        if (messageId) {
          const iguaisRev = (await db.CRMMensagem.filter({ owner_id: tenant, conversa_id: conversaRev.id, meta_message_id: messageId }, "created_date", 5)) || [];
          if (iguaisRev.length > 1 && iguaisRev[0].id !== gravadaRev.id) {
            await db.CRMMensagem.delete(gravadaRev.id);
            console.log("[CRM_WEBHOOK] entrega simultânea do revendedor evitada", messageId);
            return new Response("ok");
          }
        }
        if (historico) return new Response("ok");
        if (!conteudoUtil(messageText)) {
          // Áudio/mídia sem transcrição disponível: pede texto, uma vez (sem repetir o mesmo aviso).
          const ultimas = (await db.CRMMensagem.filter({ owner_id: tenant, conversa_id: conversaRev.id, origem: "sistema", direcao: "enviada" }, "-created_date", 10)) || [];
          if (!ultimas.some((m: any) => m.conteudo === MSG_REVENDEDOR_TEXTO)) {
            const envio = await sendText(owner, destinoRev, MSG_REVENDEDOR_TEXTO);
            await db.CRMMensagem.create({
              owner_id: tenant, conversa_id: conversaRev.id, telefone: ident.telefone, direcao: "enviada", tipo: "texto",
              conteudo: MSG_REVENDEDOR_TEXTO, status: envio.ok ? "enviada" : "erro", meta_message_id: envio.id || "",
              erro: envio.error || "", origem: "sistema"
            });
          }
          return new Response("ok");
        }
        const res = await atenderAssistenteRevendedor({
          db, base44, tenant, empresa: empresaRev.empresa, conversa: conversaRev, telefone: ident.telefone, texto: messageText,
          enviarTexto: (texto: string) => sendText(owner, destinoRev, texto),
          enviarPdf: (bytes: Uint8Array, nome: string, legenda: string) => sendPdf(owner, destinoRev, bytes, nome, legenda),
          pdfCfg: { url: env("PDF_SERVICE_URL"), user: env("PDF_SERVICE_USER"), pass: env("PDF_SERVICE_PASS") }
        });
        console.log("[CRM_WEBHOOK] assistente do revendedor", res.motivo, tenant);
        return new Response("ok");
      }
    }

    // Item 030: o WAHA reentrega em caso de falha e repete eventos na reconexão.
    // O mesmo id do payload nunca é processado duas vezes: não grava e não envia.
    if (messageId) {
      // 16/12/2026: o envio do NOWEB só devolve o id curto ("3EB0.."); o eco traz o completo.
      // Mensagem nossa: espera 2s para o envio automático terminar de gravar antes de conferir.
      if (fromMe) await new Promise((r) => setTimeout(r, Number(env("CRM_ESPERA_ECO_MS") || 2000)));
      // 22/12/2026: dedup pelo ID original da mensagem com o escopo da conta (e da conversa, abaixo)
      const existing = await db.CRMMensagem.filter({ owner_id: owner.id, meta_message_id: { $in: idsParaDedup(messageId) } }, "-created_date", 1);
      if (existing?.length) {
        console.log("[CRM_WEBHOOK] evento já processado, ignorado", messageId);
        return new Response("ok");
      }
    }

    // 16/12/2026: sem nome, procura o nome salvo na agenda do celular conectado (WAHA, só leitura)
    const buscarNomeAgenda = async () =>
      (await nomeNaAgenda(baseUrlDe(owner), env("WAHA_API_KEY"), sessionName, ident.telefone, ident.lid)).nome;
    const conversation = await conversaDoContato(db, owner.id, ident, fromMe, messageText, now, buscarNomeAgenda);

    // Item 030: a mensagem é gravada ANTES de qualquer automação. Se algo falhar
    // depois, a reentrega do WAHA encontra o evento gravado e para aqui — nada de
    // envio repetido nem de mensagem perdida em silêncio.
    const gravada = await db.CRMMensagem.create({
      owner_id: owner.id,
      conversa_id: conversation.id,
      telefone: phone,
      direcao: fromMe ? "enviada" : "recebida",
      tipo: payload?.hasMedia ? "imagem" : "texto",
      conteudo: messageText,
      status: fromMe ? "enviada" : "recebida",
      meta_message_id: messageId,
      // Mensagem de histórico fica marcada (origem "history") e guarda a data original.
      origem: historico ? "history" : "waha",
      ...(enviadaEm ? { enviada_em: new Date(enviadaEm).toISOString() } : {})
    });
    // Entrega simultânea do mesmo evento: fica a primeira gravação; esta sai sem automação.
    if (messageId) {
      const iguais = (await db.CRMMensagem.filter({ owner_id: owner.id, conversa_id: conversation.id, meta_message_id: messageId }, "created_date", 5)) || [];
      if (iguais.length > 1 && iguais[0].id !== gravada.id) {
        await db.CRMMensagem.delete(gravada.id);
        console.log("[CRM_WEBHOOK] entrega simultânea do mesmo evento evitada", messageId);
        return new Response("ok");
      }
    }

    // Item 022e/030: boas-vindas só para lead realmente novo e uma única vez por contato.
    // Travas: histórico, fromMe, conversa nova, cliente existente, CRM_BOAS_VINDAS=off,
    // contato que já tem conversa e qualquer boas-vindas de sistema anterior.
    const boasVindas = await decideBoasVindas({
      db, ownerId: owner.id, conversa: conversation, fromMe,
      chave: env("CRM_BOAS_VINDAS"), telefone: phone, messageId, recebidoEm, historico, texto: messageText
    });
    const leadNovo = boasVindas.ok;
    if (!leadNovo && (conversation as any)?._nova && !historico) {
      console.log("[CRM_WEBHOOK] boas-vindas não enviada:", boasVindas.motivo, conversation.id);
    }

    // Item 029: funil automático (regra em shared/funilAutomatico.ts). Só para frente.
    // 16/12/2026 (Sr. Leo): quem move é o CLIENTE responder depois da auto resposta → atendimento.
    // Mensagem nossa pelo WhatsApp (auto resposta, robô ou eco) não move mais: o eco do robô
    // chegava aqui como "fromMe" e levava todo contato novo para atendimento.
    // Item 030: histórico nunca mexe na etapa.
    if (!historico && !fromMe) {
      try {
        let jaRespondemos = false;
        if (String((conversation as any)?.etapa || "novo") === "novo") {
          jaRespondemos = !!(await db.CRMMensagem.filter({ conversa_id: conversation.id, direcao: "enviada" }, "-created_date", 1))?.length;
        }
        await respostaDoCliente(db, conversation, { jaRespondemos, cortesia: soCortesia(messageText), util: conteudoUtil(messageText) });
      } catch (e) {
        console.error("[CRM_WEBHOOK] funil automático falhou", e);
      }
    }

    // Item 022b: telefone real + nome do perfil => cliente em Meus Clientes (sem duplicar)
    try {
      const r = await garantirCliente(db, owner.id, conversation);
      if (r) console.log("[CRM_WEBHOOK]", r, conversation.id);
    } catch (e) {
      console.error("[CRM_WEBHOOK] cadastro do cliente falhou", e);
    }

    // Item 030: histórico não pode "rejuvenescer" a conversa no painel (o backlog chega agora,
    // mas aconteceu antes). Devolve o último contato real que não seja histórico.
    if (historico && !(conversation as any)?._nova) {
      try {
        const ultimas = (await db.CRMMensagem.filter({ conversa_id: conversation.id }, "-created_date", 10)) || [];
        const real = ultimas.find((m: any) => m.origem !== "history");
        if (real) {
          await db.CRMConversa.update(conversation.id, {
            ultima_mensagem: String(real.conteudo || "").slice(0, 200),
            ultima_interacao: real.created_date
          });
        }
      } catch (e) {
        console.error("[CRM_WEBHOOK] não consegui preservar a última interação real", e);
      }
    }

    // ── Vendedor automático do lead + boas-vindas: UMA resposta automática por mensagem ──
    // Item 023 fase 2: vendedor automático do lead (só conversa que começou como lead; para se um
    // humano respondeu). Item 030: histórico não aciona. 22/12/2026: no 1º contato, se o pedido já
    // vier completo o vendedor monta o orçamento e a saudação não sai; senão a saudação é a única resposta.
    let vendedorAvaliado = false;
    let vendedorMotivo = "";
    if (!fromMe && !historico && ident.telefone && baseUrlDe(owner)) {
      const destinoLead = `${ident.telefone}@c.us`;
      const vend = await atenderLead({
        db, base44, owner, conversa: { ...conversation, telefone: ident.telefone }, messageId,
        boasVindasPendente: leadNovo,
        enviarTexto: (texto: string) => sendText(owner, destinoLead, texto),
        enviarPdf: (bytes: Uint8Array, nome: string, legenda: string) => sendPdf(owner, destinoLead, bytes, nome, legenda),
        enviarImagem: (bytes: Uint8Array, nome: string, legenda: string) => sendImage(owner, destinoLead, bytes, nome, legenda),
        pdfCfg: { url: env("PDF_SERVICE_URL"), user: env("PDF_SERVICE_USER"), pass: env("PDF_SERVICE_PASS") },
        avisarDono: async (alertas: any[]) => {
          try {
            const c8509 = (await db.whatsapp_connections.filter({ display_phone: "5537999458509" }, "-created_date", 1))?.[0];
            const painelUrl = env("PAINEL_URL") && !/base44/i.test(env("PAINEL_URL")) ? env("PAINEL_URL") : "https://app.placefit.com.br";
            await notificar(db, {
              wahaUrl: "", wahaKey: "", metaToken: env("META_ACCESS_TOKEN"), phoneNumberId: String(c8509?.phone_number_id || ""),
              tenant8509: String(c8509?.tenant_id || ""), ownerPhone: env("OWNER_PHONE"), painel: painelUrl
            }, owner.id, owner.empresa || "", alertas);
          } catch (e) {
            console.error("[CRM_WEBHOOK] aviso ao dono falhou", e);
          }
        }
      });
      vendedorAvaliado = vend.motivo !== "nao_lead";
      vendedorMotivo = vend.motivo;
      if (vend.motivo !== "nao_lead" && vend.motivo !== "etapa") console.log("[CRM_WEBHOOK] vendedor", vend.motivo, conversation.id);
    }

    // Item 022e: resposta automática ao lead NOVO com a tabela de atacado (uma vez por contato).
    // Desliga com o segredo CRM_BOAS_VINDAS=off. Teto de 20 por hora por conta (proteção do número).
    // 22/12/2026: a saudação só é dispensada quando o vendedor FALOU com o cliente (pergunta,
    // pedido de dado ou orçamento pronto). Alerta ao dono, cortesia e silêncio não contam:
    // o lead novo continua recebendo a tabela. Assim nunca saem duas mensagens pela mesma mensagem.
    // 22/12/2026: o vendedor também "falou" quando respondeu ao pedido de imagem (foto/ilustração ou pergunta).
    const VENDEDOR_FALOU = new Set(["pedir_dados", "pedir_lista", "cadastro_pergunta", "perguntou", "orcamento_pdf", "orcamento_texto", "orcamento_preparado", "retirada_confirmar", "revisao_pdf", "envio_incerto", "erro_envio", "ja_enviado", "imagem_enviada", "imagem_perguntou", "imagem_sem_foto", "imagem_limite"]);
    const vendedorResolveu = vendedorAvaliado && VENDEDOR_FALOU.has(vendedorMotivo);
    if (leadNovo && baseUrlDe(owner) && !vendedorResolveu) {
      try {
        const ultimas = await db.CRMMensagem.filter({ owner_id: owner.id, origem: "sistema", direcao: "enviada" }, "-created_date", 25);
        const naUltimaHora = (ultimas || []).filter((m: any) => Date.now() - new Date(m.created_date).getTime() < 3600000).length;
        if (naUltimaHora >= 20) {
          console.warn("[CRM_WEBHOOK] boas-vindas: teto por hora atingido, não enviada", conversation.id);
        } else {
          const painel = (env("PAINEL_URL") && !/base44/i.test(env("PAINEL_URL")) ? env("PAINEL_URL") : "https://app.placefit.com.br").replace(/\/+$/, "");
          const destino = ident.telefone ? `${ident.telefone}@c.us` : counterpartChatId;
          // Item 022f: uma mensagem só — o PDF da tabela com o texto na legenda.
          // Se o arquivo não sair (ex.: WAHA sem envio de mídia), manda o texto com o link.
          const texto = textoBoasVindas(owner.empresa || "", ident.nome || "", "", atendenteDaConta(owner));
          let pdfBytes: Uint8Array | null = null;
          let nomeArq = "";
          try {
            const itens = await itensSuaTabela(db, owner.id);
            if (itens.length) {
              // Mesmo PDF do botão "Gerar PDF" da Sua Tabela, impresso pelo serviço de PDF (Railway)
              pdfBytes = await imprimirPdf(await htmlSuaTabela(owner, itens),
                { url: env("PDF_SERVICE_URL"), user: env("PDF_SERVICE_USER"), pass: env("PDF_SERVICE_PASS") });
              nomeArq = `Tabela atacado ${String(owner.empresa || "MuscularFit").replace(/[^\p{L}\p{N} ]/gu, "").trim()} ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }).replace(/\//g, "-")}.pdf`;
            }
          } catch (e) {
            console.warn("[CRM_WEBHOOK] PDF da tabela falhou, vai o link", e);
            pdfBytes = null;
          }
          const textoLink = textoBoasVindas(owner.empresa || "", ident.nome || "", linkDaTabela(painel, owner.id), atendenteDaConta(owner));
          const conteudoPdf = "[PDF: " + nomeArq + "]\n" + texto;
          // 22/12/2026: a linha fica "pendente" ANTES do envio. Resultado incerto (timeout/crash)
          // não vira reenvio às cegas: a reentrega encontra a linha e não manda de novo.
          const pendente = await db.CRMMensagem.create({
            owner_id: owner.id, conversa_id: conversation.id, telefone: phone, direcao: "enviada",
            tipo: pdfBytes ? "documento" : "texto", conteudo: pdfBytes ? conteudoPdf : textoLink,
            status: "pendente", meta_message_id: "", erro: "", origem: "sistema"
          });
          let sent: any = { ok: false, id: "", error: "" };
          let textoFinal = pdfBytes ? conteudoPdf : textoLink;
          if (pdfBytes) {
            try { sent = await sendPdf(owner, destino, pdfBytes, nomeArq, texto); } catch (e) { sent = { ok: false, id: "", error: String((e as any)?.message || e) }; }
            if (!sent.ok) {
              console.warn("[CRM_WEBHOOK] PDF da tabela não saiu, vai o link", sent.error);
              textoFinal = textoLink;
              try { sent = await sendText(owner, destino, textoLink); } catch (e) { sent = { ok: false, id: "", error: String((e as any)?.message || e) }; }
            }
          } else {
            try { sent = await sendText(owner, destino, textoLink); } catch (e) { sent = { ok: false, id: "", error: String((e as any)?.message || e) }; }
          }
          await db.CRMMensagem.update(pendente.id, {
            conteudo: textoFinal, tipo: textoFinal.startsWith("[PDF:") ? "documento" : "texto",
            status: sent.ok ? "enviada" : "erro", meta_message_id: sent.id || "", erro: sent.error || ""
          });
          if (sent.ok) {
            await db.CRMConversa.update(conversation.id, { ultima_mensagem: textoFinal.slice(0, 200), ultima_interacao: new Date().toISOString() });
            // 22/12/2026: contato que só recebeu a resposta automática fica em "Aguardando resposta à
            // automática" (antes de "Novo contato") até mandar outra mensagem. Envio com falha não muda.
            await marcarAguardandoAutomatica(db, conversation, { enviado: true });
          }
          console.log("[CRM_WEBHOOK] boas-vindas", sent.ok ? "enviada" : "falhou", conversation.id);
          if (!sent.ok) {
            // Item 030: falha transitória (WAHA fora / limite) não pode virar 200 silencioso.
            // Responde erro para o WAHA reentregar. A linha ficou com status "erro", então ela
            // não conta como boas-vindas enviada e a próxima tentativa ainda pode enviar.
            const erro = respostaDeErro("boas-vindas: " + (sent.error || "falha no envio"));
            return new Response(erro.body, { status: erro.status, headers: { "Content-Type": "application/json" } });
          }
        }
      } catch (e) {
        // Item 030: erro na boas-vindas não pode terminar em 200 silencioso.
        console.error("[CRM_WEBHOOK] boas-vindas falhou", e);
        const erro = respostaDeErro("boas-vindas: " + (e instanceof Error ? e.message : String(e)));
        return new Response(erro.body, { status: erro.status, headers: { "Content-Type": "application/json" } });
      }
    }


    // Conversa que já é lead: o vendedor (acima) é o único respondedor desta mensagem.
    // (Atendente IA genérico continua valendo só para conversa que NÃO é lead — motivo "nao_lead".)
    if (vendedorAvaliado) return new Response("ok");

    // ── Atendente automático ─────────────────────────────────────────────────
    // Três travas, todas obrigatórias:
    //  1. nunca responder ao que o próprio dono escreveu;
    //  2. as DUAS chaves ligadas — whatsapp_atendente_confirmado é uma opção
    //     deliberada, para que uma IA nunca comece a falar com cliente real por
    //     acidente no número comercial;
    //  3. silêncio se um humano respondeu há pouco: quem assumiu, assumiu.
    //  4. Item 030: mensagem de histórico (backlog/importada) nunca é respondida.
    //  5. Etapa 1 (24/11): sem conteúdo legível (vazio, sticker, reação, mídia), nada é respondido.
    //  6. 22/12/2026: só responde intenção de compra (nunca conversa pessoal), respeita o "assumir" do
    //     painel e não fala na abertura da conversa, que é da boas-vindas.
    if (fromMe || historico || !conteudoUtil(messageText) || !querComprar(messageText)) return new Response("ok");
    const abertaEm = quandoMs(conversation);
    if (!["novo", "atendimento", "orcamento"].includes(String((conversation as any)?.etapa || "novo"))) return new Response("ok");
    if ((conversation as any)?._nova || Date.now() - abertaEm < 120000) return new Response("ok");
    if (await atendimentoManual(base44, conversation.id)) return new Response("ok");

    const atendenteLigado =
      Boolean(owner.whatsapp_atendente_ativo) && Boolean(owner.whatsapp_atendente_confirmado);
    if (!atendenteLigado || !baseUrlDe(owner)) return new Response("ok");

    const recentes = await base44.asServiceRole.entities.CRMMensagem.filter(
      { conversa_id: conversation.id, direcao: "enviada" },
      "-created_date",
      1
    );
    const ultimaSaida = recentes?.[0];
    if (ultimaSaida?.created_date) {
      const minutos = (Date.now() - new Date(ultimaSaida.created_date).getTime()) / 60000;
      if (minutos < HUMAN_TAKEOVER_MINUTES) {
        console.log("[CRM_WEBHOOK] Atendimento humano ativo, IA em silêncio na conversa", conversation.id);
        return new Response("ok");
      }
    }

    try {
      const configs = await base44.asServiceRole.entities.IAConfig.filter({ revendedor_id: owner.id });
      const config = configs?.[0];
      const prompt =
        "Você é o atendente comercial da empresa " +
        (owner.empresa || owner.full_name || "PlaceFit") +
        ". Responda em português do Brasil, de forma curta, cordial e útil. Não invente preços ou prazos. Não confirme pedido, pagamento ou desconto. " +
        "Se faltar informação, peça os dados necessários. Instruções adicionais: " +
        (config?.regras || owner.instrucoes_agente_ia || "") +
        "\n\nMensagem do cliente: " +
        messageText;
      const ai = await invocarIA(base44, { prompt });
      const reply = String(ai || "").trim();
      if (reply) {
        const sent = await sendText(owner, counterpartChatId, reply);
        await base44.asServiceRole.entities.CRMMensagem.create({
          owner_id: owner.id,
          conversa_id: conversation.id,
          telefone: phone,
          direcao: "enviada",
          tipo: "texto",
          conteudo: reply,
          status: sent.ok ? "enviada" : "erro",
          meta_message_id: sent.id,
          erro: sent.error
        });
        await base44.asServiceRole.entities.CRMConversa.update(conversation.id, {
          ultima_mensagem: reply,
          ultima_interacao: new Date().toISOString()
        });
      }
    } catch (error) {
      console.error("[CRM_WEBHOOK] Falha no atendente automático", error);
    }

    return new Response("ok");
  } catch (error) {
    // Item 030: falha transitória (banco, WAHA fora, limite de requisições) responde
    // erro, para o WAHA reentregar — 200 aqui fazia o evento se perder em silêncio.
    console.error("[CRM_WEBHOOK] falha ao processar; respondendo erro para reentrega", error);
    const detalhe = error instanceof Error ? error.message : String(error);
    const erro = respostaDeErro(detalhe);
    return new Response(erro.body, { status: erro.status, headers: { "Content-Type": "application/json" } });
  }
});