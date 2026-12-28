import React, { useEffect, useMemo, useRef, useState } from "react";
import { base44 } from "@/api/base44Client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import WhatsAppSetup from "@/components/whatsapp/WhatsAppSetup";
import AlertasCRM from "@/components/crm/AlertasCRM";
import useGamificacaoCrm from "@/components/crm/gamificacao/useGamificacaoCrm";
import PlacarBadge from "@/components/crm/gamificacao/PlacarBadge";
import SemaforoBadge from "@/components/crm/gamificacao/SemaforoBadge";
import BotControle from "@/components/crm/gamificacao/BotControle";
import ProximoPassoBotao from "@/components/crm/gamificacao/ProximoPassoBotao";
import GamificacaoTab from "@/components/crm/gamificacao/GamificacaoTab";
import { ChipLista, FiltroListas, ListasDaConversa } from "@/components/crm/ListasCRM";
import FunilBoard from "@/components/crm/funil/FunilBoard";
import ConfigEtapas from "@/components/crm/config/ConfigEtapas";
import { ANTIGOS, DIAS_NOVO, ehAntigo, quandoUTC } from "@/components/crm/funil/etapasFunil";
import { carregarEtapas, chaveDeEtapa, ordenarEtapas, visualDaEtapa } from "@/lib/crmEtapas";
import CorrigirLeo from "@/components/crm/CorrigirLeo";
import ClienteDaConversa from "@/components/crm/ClienteDaConversa";
import IdentificacaoCompra from "@/components/crm/IdentificacaoCompra";
import {
  ArrowUpRight, Check, CheckCheck, CircleAlert, Copy,
  FileText, LayoutGrid, Loader2, MessageCircle, MessageSquare, Plus, RefreshCw,
  Search, Send, Settings, Smartphone, Trash2, Trophy, Users, Wifi, WifiOff
} from "lucide-react";

const normalizePhone = (value) => {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  return digits.startsWith("55") ? digits : digits.length >= 10 ? "55" + digits : digits;
};
const formatPhone = (value) => {
  const digits = normalizePhone(value);
  if (!digits) return "Sem telefone";
  const local = digits.startsWith("55") ? digits.slice(2) : digits;
  return local.length >= 10 ? "+55 (" + local.slice(0, 2) + ") " + local.slice(2, -4) + "-" + local.slice(-4) : "+" + digits;
};
// Item 022: só exibe como telefone o que é telefone brasileiro real (55 + DDD + número).
// Identificador opaco (LID) ou número que não fecha nunca aparece como "+55 (..)": vira "Não identificado".
const NAO_IDENTIFICADO = "Não identificado";
const telefoneReal = (conversation) => {
  const digits = String(conversation?.telefone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (conversation?.contato_lid && digits === String(conversation.contato_lid)) return "";
  return digits.startsWith("55") && (digits.length === 12 || digits.length === 13) ? digits : "";
};
const contactPhone = (conversation) => {
  const digits = telefoneReal(conversation);
  return digits ? formatPhone(digits) : NAO_IDENTIFICADO;
};
// 16/12/2026: "Não identificado" gravado no nome não esconde o telefone real — o card mostra o número.
const NOMES_VAZIOS = [NAO_IDENTIFICADO.toLowerCase(), "unknown", "desconhecido"];
const contactName = (conversation) => {
  const nome = String(conversation?.nome_contato || "").trim();
  if (!nome || /^[\d\s+()-]+$/.test(nome) || NOMES_VAZIOS.includes(nome.toLowerCase())) return telefoneReal(conversation) ? formatPhone(telefoneReal(conversation)) : NAO_IDENTIFICADO;
  return nome;
};
// Item 022d: tempo desde o orçamento, para o follow-up do funil.
const ETAPAS_COM_ORCAMENTO = ["orcamento", "aguardando_resposta", "negociacao"];
const formatTime = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
};

function StatusIcon({ status }) {
  if (status === "erro") return <CircleAlert className="h-3.5 w-3.5 text-red-500" />;
  if (status === "lida") return <CheckCheck className="h-3.5 w-3.5 text-sky-500" />;
  if (status === "entregue") return <CheckCheck className="h-3.5 w-3.5 text-slate-500" />;
  return <Check className="h-3.5 w-3.5 text-slate-500" />;
}

export default function CRMWhatsApp() {
  const { toast } = useToast();
  const scrollRef = useRef(null);
  const [me, setMe] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [ownerId, setOwnerId] = useState("");
  const [conversations, setConversations] = useState([]);
  const [messages, setMessages] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [templates, setTemplates] = useState([]);
  // Listas do CRM (CRMLista): segmentos e ações; uma conversa pode estar em várias.
  const [listas, setListas] = useState([]);
  // Etapas do funil (CRMEtapa): configuráveis em Configuração. A ordem define as colunas.
  const [etapas, setEtapas] = useState([]);
  const [filtroLista, setFiltroLista] = useState("todas");
  // 16/12/2026: filtro por etapa na lista de conversas. "todas" esconde os Antigos (novos com +15 dias),
  // que continuam aparecendo na busca e no filtro "Antigos".
  const [filtroEtapa, setFiltroEtapa] = useState("todas");
  const [selectedId, setSelectedId] = useState("");
  const [tab, setTab] = useState("conversas");
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState(null);
  const [newOpen, setNewOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [newContact, setNewContact] = useState({ cliente_id: "", nome: "", telefone: "" });
  const [newTemplate, setNewTemplate] = useState({ titulo: "", conteudo: "" });
  // Item 022d: conversa -> { numero, criado, retorno } do orçamento mais recente do cliente
  const [orcInfo, setOrcInfo] = useState({});
  const [agora, setAgora] = useState(Date.now());
  // Treinar o Léo V1: resposta do bot sendo corrigida (só admin)
  const [corrigindo, setCorrigindo] = useState(null);

  // Item 024: camada de gamificação (placar, semáforo, ranking, assumir conversa).
  // Só painel: lê orçamentos/mensagens e grava estado. Não envia nada.
  const gam = useGamificacaoCrm({ ownerId, conversations, clientes: customers, usuario: me, agora });

  useEffect(() => { initialize(); }, []);
  useEffect(() => {
    const timer = setInterval(() => setAgora(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (ownerId) loadOrcamentoInfo(ownerId, conversations);
  }, [ownerId, conversations]);
  useEffect(() => {
    if (ownerId) loadWorkspace(ownerId);
  }, [ownerId]);
  useEffect(() => {
    if (selectedId) loadMessages(selectedId);
    else setMessages([]);
  }, [selectedId]);
  useEffect(() => {
    if (!ownerId || !base44.entities.CRMMensagem?.subscribe) return undefined;
    try {
      const unsubscribeMessages = base44.entities.CRMMensagem.subscribe((event) => {
        if (event?.data?.owner_id !== ownerId) return;
        if (event?.data?.conversa_id === selectedId) loadMessages(selectedId);
        loadConversations(ownerId);
      });
      const unsubscribeConversations = base44.entities.CRMConversa.subscribe((event) => {
        if (event?.data?.owner_id === ownerId) loadConversations(ownerId);
      });
      return () => {
        unsubscribeMessages?.();
        unsubscribeConversations?.();
      };
    } catch {
      return undefined;
    }
  }, [ownerId, selectedId]);
  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function initialize() {
    try {
      const user = await base44.auth.me();
      setMe(user);
      if (user.role === "admin") {
        const users = await base44.entities.User.list("-created_date", 500);
        const usable = (users || [])
          .filter((item) => item.role !== "admin" || item.id === user.id)
          .map((item) => ({
            id: item.id,
            name: item.empresa || item.full_name || item.email,
            configured: Boolean(item.whatsapp_waha_url),
            active: Boolean(item.whatsapp_atendente_ativo && item.whatsapp_atendente_confirmado)
          }));
        const sorted = usable.sort((a, b) => Number(b.configured) - Number(a.configured) || a.name.localeCompare(b.name));
        setAccounts(sorted);
        const preferred = sorted.find((item) => item.configured && item.active) || sorted.find((item) => item.configured);
        setOwnerId(preferred?.id || user.id);
      } else {
        setAccounts([{ id: user.id, name: user.empresa || user.full_name || user.email }]);
        setOwnerId(user.id);
      }
    } catch (error) {
      toast({ title: "Erro ao abrir o CRM", description: error?.message || "Não foi possível carregar a conta.", variant: "destructive" });
      setLoading(false);
    }
  }

  // Item 022d: para os leads em Orçamento/Negociação, quando saiu o último orçamento do cliente
  // e se o cliente mandou mensagem depois dele. Só leitura.
  async function loadOrcamentoInfo(id, rows) {
    try {
      const comCliente = (rows || []).filter((c) => c.cliente_id);
      const alvo = comCliente.filter((c) => ETAPAS_COM_ORCAMENTO.includes(c.etapa));
      if (!comCliente.length) { setOrcInfo({}); return; }
      const orcs = await base44.entities.Pedido.filter({ fornecedor_id: id, tipo: "orcamento" }, "-created_date", 1000).catch(() => []);
      const ultimoPorCliente = {};
      const qtdPorCliente = {};
      for (const o of orcs || []) {
        if (!o.cliente_id || String(o.status || "") === "cancelado") continue;
        if (!ultimoPorCliente[o.cliente_id]) ultimoPorCliente[o.cliente_id] = o;
        qtdPorCliente[o.cliente_id] = (qtdPorCliente[o.cliente_id] || 0) + 1;
      }
      const info = {};
      // 16/12/2026: todo card mostra quantos orçamentos o cliente tem (abre a conversa com a lista).
      for (const c of comCliente) if (qtdPorCliente[c.cliente_id]) info[c.id] = { qtd: qtdPorCliente[c.cliente_id] };
      await Promise.all(alvo.map(async (c) => {
        const orc = ultimoPorCliente[c.cliente_id];
        if (!orc) return;
        const recebidas = await base44.entities.CRMMensagem.filter({ conversa_id: c.id, direcao: "recebida" }, "-created_date", 1).catch(() => []);
        const ultima = recebidas?.[0]?.created_date || "";
        const respondeu = ultima && quandoUTC(ultima) > quandoUTC(orc.created_date);
        info[c.id] = { ...(info[c.id] || {}), numero: orc.numero_pedido, criado: orc.created_date, retorno: respondeu ? ultima : "" };
      }));
      setOrcInfo(info);
    } catch {
      /* o funil continua sem o tempo do orçamento */
    }
  }

  async function loadConversations(id) {
    // 16/12/2026: a MuscularFit passou de 500 conversas; as mais paradas sumiam da lista.
    const rows = await base44.entities.CRMConversa.filter({ owner_id: id, ativo: true }, "-ultima_interacao", 1000);
    setConversations(rows || []);
    return rows || [];
  }

  async function loadWorkspace(id) {
    setLoading(true);
    try {
      const [rows, customerRows, templateRows, result, listaRows, etapaRows] = await Promise.all([
        loadConversations(id),
        base44.entities.Cliente.filter({ fornecedor_id: id }, "-created_date", 500).catch(() => []),
        base44.entities.CRMTemplate.filter({ owner_id: id, ativo: true }, "-updated_date", 200).catch(() => []),
        base44.functions.invoke("crm-whatsapp", { action: "status", owner_id: id }).catch(() => null),
        base44.entities.CRMLista.filter({ owner_id: id, ativo: true }, "ordem", 200).catch(() => []),
        carregarEtapas(id).catch(() => [])
      ]);
      setCustomers(customerRows || []);
      setTemplates(templateRows || []);
      setListas(listaRows || []);
      setEtapas(etapaRows || []);
      setFiltroLista((atual) => atual === "todas" || atual === "sem_lista" || (listaRows || []).some((l) => l.id === atual) ? atual : "todas");
      setStatus(result?.data || null);
      setSelectedId((current) => rows.some((item) => item.id === current) ? current : (rows[0]?.id || ""));
    } catch (error) {
      toast({ title: "Erro ao carregar o CRM", description: error?.response?.data?.error || error?.message, variant: "destructive" });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  async function refreshWorkspace() {
    setRefreshing(true);
    await loadWorkspace(ownerId);
  }

  async function loadMessages(conversationId) {
    try {
      const rows = await base44.entities.CRMMensagem.filter({ conversa_id: conversationId }, "created_date", 500);
      setMessages(rows || []);
      const current = conversations.find((item) => item.id === conversationId);
      if (current?.nao_lidas) {
        await base44.entities.CRMConversa.update(conversationId, { nao_lidas: 0 });
        setConversations((items) => items.map((item) => item.id === conversationId ? { ...item, nao_lidas: 0 } : item));
      }
    } catch (error) {
      console.error("Erro ao carregar mensagens", error);
    }
  }

  const selected = useMemo(() => conversations.find((item) => item.id === selectedId) || null, [conversations, selectedId]);
  const listasPorId = useMemo(() => Object.fromEntries(listas.map((l) => [l.id, l])), [listas]);
  const filtered = useMemo(() => {
    let rows = conversations;
    if (filtroLista === "sem_lista") rows = rows.filter((item) => !(item.listas || []).some((id) => listasPorId[id]));
    else if (filtroLista !== "todas") rows = rows.filter((item) => (item.listas || []).includes(filtroLista));
    const value = search.toLowerCase().trim();
    if (filtroEtapa === ANTIGOS) rows = rows.filter((item) => ehAntigo(item, agora));
    else if (filtroEtapa !== "todas") rows = rows.filter((item) => (item.etapa || "novo") === filtroEtapa && !ehAntigo(item, agora));
    else if (!value) rows = rows.filter((item) => !ehAntigo(item, agora));
    if (!value) return rows;
    const digitos = value.replace(/\D/g, "");
    return rows.filter((item) =>
      [item.nome_contato, item.ultima_mensagem].some((field) => String(field || "").toLowerCase().includes(value)) ||
      (digitos.length >= 3 && String(item.telefone || "").includes(digitos))
    );
  }, [conversations, search, filtroLista, filtroEtapa, listasPorId, agora]);

  // Chips de etapa: contagem sobre o filtro de lista atual (sem busca), Antigos separados.
  const contagemEtapas = useMemo(() => {
    const conta = { todas: 0, [ANTIGOS]: 0 };
    for (const item of conversations) {
      if (ehAntigo(item, agora)) { conta[ANTIGOS] += 1; continue; }
      conta.todas += 1;
      const chave = item.etapa || "novo";
      conta[chave] = (conta[chave] || 0) + 1;
    }
    return conta;
  }, [conversations, agora]);
  // Filtro de listas só aparece se a conta usa listas (na MuscularFit eram chips do curso, todos zerados).
  const usaListas = useMemo(() => conversations.some((item) => (item.listas || []).some((id) => listasPorId[id])), [conversations, listasPorId]);

  async function toggleLista(conversation, listaId) {
    const atuais = conversation.listas || [];
    const novas = atuais.includes(listaId) ? atuais.filter((id) => id !== listaId) : [...atuais, listaId];
    setConversations((items) => items.map((item) => item.id === conversation.id ? { ...item, listas: novas } : item));
    try {
      await base44.entities.CRMConversa.update(conversation.id, { listas: novas });
    } catch (error) {
      setConversations((items) => items.map((item) => item.id === conversation.id ? { ...item, listas: atuais } : item));
      toast({ title: "Erro ao atualizar as listas", description: error?.message, variant: "destructive" });
    }
  }

  async function criarLista(nome) {
    if (listas.some((l) => l.nome.toLowerCase() === nome.toLowerCase())) {
      toast({ title: "Já existe uma lista com esse nome", variant: "destructive" });
      return;
    }
    try {
      const row = await base44.entities.CRMLista.create({
        owner_id: ownerId,
        nome,
        tipo: "segmento",
        cor: "#475569",
        ordem: listas.reduce((max, l) => Math.max(max, Number(l.ordem || 0)), 0) + 1,
        ativo: true,
        equipe_ids: []
      });
      setListas((items) => [...items, row]);
      if (selected) await toggleLista(selected, row.id);
    } catch (error) {
      toast({ title: "Não foi possível criar a lista", description: error?.message, variant: "destructive" });
    }
  }

  async function createConversation() {
    const selectedCustomer = customers.find((item) => item.id === newContact.cliente_id);
    const name = (newContact.nome || selectedCustomer?.nome || "").trim();
    const phone = normalizePhone(newContact.telefone || selectedCustomer?.telefone || selectedCustomer?.whatsapp);
    if (!name || !phone) {
      toast({ title: "Informe nome e WhatsApp", variant: "destructive" });
      return;
    }
    try {
      const existing = conversations.find((item) => normalizePhone(item.telefone) === phone);
      if (existing) {
        setSelectedId(existing.id);
        setNewOpen(false);
        setTab("conversas");
        return;
      }
      const record = await base44.entities.CRMConversa.create({
        owner_id: ownerId,
        cliente_id: selectedCustomer?.id || "",
        nome_contato: name,
        telefone: phone,
        etapa: "novo",
        ultima_mensagem: "",
        ultima_interacao: new Date().toISOString(),
        nao_lidas: 0,
        origem: "crm",
        ativo: true
      });
      await loadConversations(ownerId);
      setSelectedId(record.id);
      setNewOpen(false);
      setTab("conversas");
      setNewContact({ cliente_id: "", nome: "", telefone: "" });
    } catch (error) {
      toast({ title: "Não foi possível criar a conversa", description: error?.message, variant: "destructive" });
    }
  }

  // Grava a etapa da conversa (fonte da verdade da coluna no funil). A tela muda
  // na hora e volta ao lugar de origem se o salvamento falhar, para o card nunca
  // aparecer numa coluna que não ficou gravada.
  async function updateStage(conversation, stage) {
    const anterior = conversation.etapa;
    if ((anterior || "novo") === stage) return;
    setConversations((items) => items.map((item) => item.id === conversation.id ? { ...item, etapa: stage } : item));
    try {
      await base44.entities.CRMConversa.update(conversation.id, { etapa: stage });
    } catch (error) {
      setConversations((items) => items.map((item) => item.id === conversation.id ? { ...item, etapa: anterior } : item));
      toast({ title: "Erro ao atualizar a etapa", description: error?.message, variant: "destructive" });
    }
  }

  // 16/12/2026: liga a conversa a um cadastro de Meus Clientes (mostra orçamentos e vendas dele).
  async function vincularCliente(conversation, clienteId) {
    if (!conversation?.id || !clienteId) return;
    const anterior = conversation.cliente_id || "";
    setConversations((items) => items.map((item) => item.id === conversation.id ? { ...item, cliente_id: clienteId } : item));
    try {
      await base44.entities.CRMConversa.update(conversation.id, { cliente_id: clienteId });
      toast({ title: "Cliente vinculado à conversa" });
    } catch (error) {
      setConversations((items) => items.map((item) => item.id === conversation.id ? { ...item, cliente_id: anterior } : item));
      toast({ title: "Erro ao vincular o cliente", description: error?.message, variant: "destructive" });
    }
  }

  // Etapas configuráveis (CRM → Configuração): a coluna do funil, o seletor da
  // conversa e os selos leem esta lista; a primeira etapa é o destino padrão.
  const etapaVisual = (valor, conversa) => {
    if (conversa && ehAntigo(conversa, agora)) return { nome: "Antigo", color: "bg-slate-100 text-slate-500", dot: "bg-slate-300" };
    const encontrada = etapas.find((item) => item.chave === (valor || "")) || etapas[0];
    return { nome: encontrada?.nome || "Novo contato", ...visualDaEtapa(encontrada?.cor) };
  };

  async function criarEtapa({ nome, cor }) {
    const base = chaveDeEtapa(nome) || "etapa";
    let chave = base;
    let sufixo = 2;
    while (etapas.some((item) => item.chave === chave)) { chave = base + "_" + sufixo; sufixo += 1; }
    const ordem = etapas.reduce((max, item) => Math.max(max, Number(item.ordem || 0)), 0) + 1;
    try {
      const row = await base44.entities.CRMEtapa.create({ owner_id: ownerId, chave, nome, cor, ordem, sistema: false, ativo: true });
      setEtapas((items) => ordenarEtapas([...items, row]));
      toast({ title: "Etapa criada", description: "A coluna já aparece no funil comercial." });
    } catch (error) {
      toast({ title: "Não foi possível criar a etapa", description: error?.message, variant: "destructive" });
    }
  }

  async function editarEtapa(etapa, { nome, cor }) {
    try {
      await base44.entities.CRMEtapa.update(etapa.id, { nome, cor });
      setEtapas((items) => ordenarEtapas(items.map((item) => item.id === etapa.id ? { ...item, nome, cor } : item)));
      toast({ title: "Etapa atualizada" });
    } catch (error) {
      toast({ title: "Não foi possível salvar a etapa", description: error?.message, variant: "destructive" });
    }
  }

  async function moverEtapa(etapa, direcao) {
    const lista = ordenarEtapas(etapas);
    const indice = lista.findIndex((item) => item.id === etapa.id);
    if (indice < 0 || !lista[indice + direcao]) return;
    const trocadas = lista.map((item, posicao) => posicao === indice ? lista[indice + direcao] : posicao === indice + direcao ? etapa : item)
      .map((item, posicao) => ({ ...item, ordem: posicao }));
    setEtapas(trocadas);
    try {
      await base44.entities.CRMEtapa.bulkUpdate(trocadas.map((item) => ({ id: item.id, ordem: item.ordem })));
    } catch (error) {
      setEtapas(lista);
      toast({ title: "Não foi possível reordenar", description: error?.message, variant: "destructive" });
    }
  }

  async function excluirEtapa(etapa) {
    if (etapa.sistema) return;
    const destino = etapas.find((item) => item.chave !== etapa.chave);
    if (!destino) return;
    try {
      await base44.entities.CRMConversa.updateMany({ owner_id: ownerId, etapa: etapa.chave }, { $set: { etapa: destino.chave } });
      await base44.entities.CRMEtapa.delete(etapa.id);
      setEtapas((items) => items.filter((item) => item.id !== etapa.id));
      await loadConversations(ownerId);
      toast({ title: "Etapa excluída", description: "As conversas dessa etapa foram para " + destino.nome + "." });
    } catch (error) {
      toast({ title: "Não foi possível excluir a etapa", description: error?.message, variant: "destructive" });
    }
  }

  async function assumirConversa(conversa) {
    try {
      await gam.assumirConversa(conversa);
      toast({ title: "Conversa assumida", description: "O bot fica em silêncio só neste contato até você devolver." });
    } catch (error) {
      toast({ title: "Não foi possível assumir", description: error?.message, variant: "destructive" });
    }
  }

  async function devolverAoBot(conversa) {
    try {
      await gam.devolverAoBot(conversa);
      toast({ title: "Conversa devolvida ao bot", description: "O atendimento automático volta a responder este contato." });
    } catch (error) {
      toast({ title: "Não foi possível devolver", description: error?.message, variant: "destructive" });
    }
  }

  async function registrarProximoPasso(conversa, descricao) {
    try {
      await gam.registrarProximoPasso(conversa, descricao);
      toast({ title: "Próximo passo registrado", description: "O aviso saiu da fila desta conversa." });
    } catch (error) {
      toast({ title: "Não foi possível registrar", description: error?.message, variant: "destructive" });
    }
  }

  async function salvarConfigGamificacao(valores) {
    try {
      await gam.salvarConfig(valores);
      toast({ title: "Regras atualizadas" });
    } catch (error) {
      toast({ title: "Não foi possível salvar as regras", description: error?.message, variant: "destructive" });
    }
  }

  async function sendMessage(template) {
    if (!selected) return;
    if (!status?.configured) {
      toast({ title: "WhatsApp não configurado", description: "Abra a aba Configuração para conectar a conta.", variant: "destructive" });
      setTab("configuracao");
      return;
    }
    if (!template && !draft.trim()) return;
    setSending(true);
    try {
      const payload = template
        ? { action: "send_template", template_id: template.id, template_name: template.nome }
        : { action: "send_text", text: draft.trim() };
      await base44.functions.invoke("crm-whatsapp", {
        ...payload,
        owner_id: ownerId,
        conversa_id: selected.id,
        to: selected.telefone
      });
      setDraft("");
      setTemplatePickerOpen(false);
      await Promise.all([loadMessages(selected.id), loadConversations(ownerId)]);
      toast({ title: template ? "Template enviado" : "Mensagem enviada" });
    } catch (error) {
      await loadMessages(selected.id);
      toast({
        title: "Falha no envio",
        description: error?.response?.data?.error || error?.message || "Confira se a sessão do WhatsApp está conectada.",
        variant: "destructive"
      });
    } finally {
      setSending(false);
    }
  }

  async function syncTemplates() {
    setSyncing(true);
    try {
      const response = await base44.functions.invoke("crm-whatsapp", { action: "sync_templates", owner_id: ownerId });
      const aviso = response?.data?.aviso || "";
      const rows = await base44.entities.CRMTemplate.filter({ owner_id: ownerId, ativo: true }, "-updated_date", 200);
      setTemplates(rows || []);
      toast({ title: "Modelos atualizados", description: aviso || "Suas mensagens rápidas estão prontas para uso." });
    } catch (error) {
      toast({ title: "Não foi possível sincronizar", description: error?.response?.data?.error || error?.message, variant: "destructive" });
    } finally {
      setSyncing(false);
    }
  }

  async function createTemplate() {
    if (!newTemplate.titulo.trim() || !newTemplate.conteudo.trim()) {
      toast({ title: "Informe título e mensagem", variant: "destructive" });
      return;
    }
    try {
      const name = newTemplate.titulo.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
      const row = await base44.entities.CRMTemplate.create({
        owner_id: ownerId,
        nome: name || "mensagem_rapida",
        titulo: newTemplate.titulo.trim(),
        conteudo: newTemplate.conteudo.trim(),
        categoria: "LOCAL",
        idioma: "pt_BR",
        status: "LOCAL",
        origem: "local",
        ativo: true
      });
      setTemplates((items) => [row, ...items]);
      setTemplateOpen(false);
      setNewTemplate({ titulo: "", conteudo: "" });
      toast({ title: "Mensagem rápida criada" });
    } catch (error) {
      toast({ title: "Erro ao criar template", description: error?.message, variant: "destructive" });
    }
  }

  async function archiveTemplate(template) {
    try {
      await base44.entities.CRMTemplate.update(template.id, { ativo: false });
      setTemplates((items) => items.filter((item) => item.id !== template.id));
    } catch (error) {
      toast({ title: "Erro ao remover template", description: error?.message, variant: "destructive" });
    }
  }

  function applyTemplate(template) {
    // O modelo entra como rascunho para revisão antes de sair. Não existe mais
    // template aprovado pela Meta que justifique envio direto.
    setDraft(template.conteudo);
    setTemplatePickerOpen(false);
    setTab("conversas");
    if (!selected) toast({ title: "Selecione uma conversa para usar esta mensagem." });
  }

  const unread = conversations.reduce((sum, item) => sum + Number(item.nao_lidas || 0), 0);
  const inProgress = conversations.filter((item) => ["atendimento", "orcamento", "aguardando_resposta", "negociacao"].includes(item.etapa)).length;
  const won = conversations.filter((item) => item.etapa === "ganho").length;
  const webhookUrl = typeof window !== "undefined" ? window.location.origin + "/functions/crm-whatsapp-webhook" : "";

  if (loading && !me) {
    return <div className="flex min-h-[65vh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-emerald-600" /></div>;
  }

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-1 py-4 md:px-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-600 text-white"><MessageCircle className="h-6 w-6" /></div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950">CRM WhatsApp</h1>
              <p className="text-sm text-slate-500">Conversas, contatos, funil comercial e templates.</p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AlertasCRM ownerId={ownerId} onAbrirConversa={(id) => { setSelectedId(id); setTab("conversas"); }} />
          {me?.role === "admin" && accounts.length > 1 && (
            <Select value={ownerId} onValueChange={setOwnerId}>
              <SelectTrigger className="w-[250px] bg-white"><SelectValue placeholder="Selecionar conta" /></SelectTrigger>
              <SelectContent>
                {accounts.map((account) => <SelectItem key={account.id} value={account.id}>{account.name}{account.configured ? " · WhatsApp" : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Badge className={status?.configured ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-700"}>
            {status?.configured ? <Wifi className="mr-1.5 h-3.5 w-3.5" /> : <WifiOff className="mr-1.5 h-3.5 w-3.5" />}
            {status?.configured ? "WhatsApp conectado" : "Configuração pendente"}
          </Badge>
          <Button variant="outline" size="icon" onClick={refreshWorkspace} disabled={refreshing}><RefreshCw className={"h-4 w-4 " + (refreshing ? "animate-spin" : "")} /></Button>
          <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setNewOpen(true)}><Plus className="mr-2 h-4 w-4" />Nova conversa</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Conversas", value: conversations.length, icon: MessageSquare, color: "text-slate-700 bg-slate-100" },
          { label: "Não lidas", value: unread, icon: MessageCircle, color: "text-blue-700 bg-blue-100" },
          { label: "Em negociação", value: inProgress, icon: LayoutGrid, color: "text-amber-700 bg-amber-100" },
          { label: "Vendas ganhas", value: won, icon: CheckCheck, color: "text-emerald-700 bg-emerald-100" }
        ].map((metric) => (
          <Card key={metric.label} className="border-slate-200 shadow-none">
            <CardContent className="flex items-center gap-3 p-4">
              <div className={"rounded-xl p-2.5 " + metric.color}><metric.icon className="h-4 w-4" /></div>
              <div><p className="text-xs text-slate-500">{metric.label}</p><p className="text-xl font-semibold text-slate-900">{metric.value}</p></div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
          <TabsTrigger value="conversas" className="gap-2"><MessageSquare className="h-4 w-4" />Conversas</TabsTrigger>
          <TabsTrigger value="funil" className="gap-2"><LayoutGrid className="h-4 w-4" />Funil comercial</TabsTrigger>
          <TabsTrigger value="gamificacao" className="gap-2"><Trophy className="h-4 w-4" />Gamificação</TabsTrigger>
          <TabsTrigger value="templates" className="gap-2"><FileText className="h-4 w-4" />Templates</TabsTrigger>
          <TabsTrigger value="configuracao" className="gap-2"><Settings className="h-4 w-4" />Configuração</TabsTrigger>
        </TabsList>

        <TabsContent value="conversas" className="mt-0">
          <div className="grid min-h-[610px] overflow-hidden rounded-2xl border border-slate-200 bg-white lg:grid-cols-[350px_minmax(0,1fr)]">
            <aside className="border-b border-slate-200 lg:border-b-0 lg:border-r">
              <div className="border-b border-slate-100 p-4">
                <div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar contato ou mensagem..." className="h-10 border-slate-200 pl-9" /></div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {[
                    { chave: "todas", nome: "Todas" },
                    ...etapas.map((etapa) => ({ chave: etapa.chave, nome: etapa.chave === "novo" ? "Novos (" + DIAS_NOVO + " dias)" : etapa.nome })),
                    { chave: ANTIGOS, nome: "Antigos" }
                  ].filter((chip) => chip.chave === "todas" || chip.chave === filtroEtapa || contagemEtapas[chip.chave]).map((chip) => (
                    <button
                      key={chip.chave}
                      onClick={() => setFiltroEtapa(chip.chave)}
                      className={"rounded-full border px-2.5 py-1 text-[11px] font-medium transition " + (filtroEtapa === chip.chave ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-emerald-300")}
                    >
                      {chip.nome} <span className="opacity-70">{contagemEtapas[chip.chave] || 0}</span>
                    </button>
                  ))}
                </div>
                {usaListas && <FiltroListas listas={listas} conversas={conversations} valor={filtroLista} onChange={setFiltroLista} />}
              </div>
              <div className="max-h-[560px] overflow-y-auto">
                {filtered.length === 0 ? (
                  <div className="px-6 py-16 text-center"><Users className="mx-auto h-9 w-9 text-slate-300" /><p className="mt-3 text-sm font-medium text-slate-600">Nenhuma conversa encontrada.</p><Button variant="link" onClick={() => setNewOpen(true)}>Criar primeiro contato</Button></div>
                ) : filtered.map((conversation) => (
                  <button key={conversation.id} onClick={() => setSelectedId(conversation.id)} className={"flex w-full gap-3 border-b border-slate-100 p-4 text-left transition hover:bg-slate-50 " + (selectedId === conversation.id ? "bg-emerald-50" : "")}>
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-semibold text-slate-700">{contactName(conversation).replace(/[^\p{L}\d]/gu, "").slice(0, 2).toUpperCase()}</div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2"><p className="truncate text-sm font-semibold text-slate-900">{contactName(conversation)}</p><div className="flex shrink-0 items-center gap-1.5"><SemaforoBadge compacto semaforo={gam.dadosPorConversa[conversation.id]?.semaforo} /><span className="text-[11px] text-slate-400">{formatTime(conversation.ultima_interacao)}</span></div></div>
                      <p className="mt-0.5 truncate text-xs text-slate-500">{conversation.ultima_mensagem || contactPhone(conversation)}</p>
                      <div className="mt-2 flex items-center justify-between"><div className="flex items-center gap-1.5"><Badge className={"border-0 text-[10px] " + etapaVisual(conversation.etapa, conversation).color}>{etapaVisual(conversation.etapa, conversation).nome}</Badge><PlacarBadge compacto dados={gam.dadosPorConversa[conversation.id]} /></div>{conversation.nao_lidas > 0 && <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">{conversation.nao_lidas}</span>}</div>
                      {(conversation.listas || []).some((id) => listasPorId[id]) && (
                        <div className="mt-1.5 flex flex-wrap gap-1">{(conversation.listas || []).filter((id) => listasPorId[id]).map((id) => <ChipLista key={id} compacto lista={listasPorId[id]} />)}</div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </aside>

            {!selected ? (
              <div className="flex min-h-[460px] flex-col items-center justify-center bg-slate-50 px-6 text-center"><MessageCircle className="h-14 w-14 text-slate-300" /><h2 className="mt-4 text-lg font-semibold text-slate-800">Selecione uma conversa</h2><p className="mt-1 max-w-sm text-sm text-slate-500">Escolha um contato ao lado ou inicie uma nova conversa pelo WhatsApp.</p></div>
            ) : (
              <section className="flex min-h-[610px] flex-col">
                <div className="space-y-3 border-b border-slate-200 px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div><p className="font-semibold text-slate-900">{contactName(selected)}</p><p className="text-xs text-slate-500">{contactPhone(selected)}</p></div>
                    <div className="flex items-center gap-2">
                      <Select value={selected.etapa || "novo"} onValueChange={(value) => updateStage(selected, value)}><SelectTrigger className="h-9 w-[175px]"><SelectValue /></SelectTrigger><SelectContent>{etapas.map((etapa) => <SelectItem key={etapa.chave} value={etapa.chave}>{etapa.nome}</SelectItem>)}</SelectContent></Select>
                      <Button variant="outline" size="icon" disabled={!telefoneReal(selected)} onClick={() => window.open("https://wa.me/" + telefoneReal(selected), "_blank", "noopener,noreferrer")} title={telefoneReal(selected) ? "Abrir no WhatsApp" : "Contato não identificado: sem telefone real"}><ArrowUpRight className="h-4 w-4" /></Button>
                    </div>
                  </div>
                  <ClienteDaConversa conversa={selected} ownerId={ownerId} clientes={customers} onVincular={vincularCliente} />
                  <IdentificacaoCompra conversa={selected} onSaved={(id, dados) => { setConversations((items) => items.map((item) => item.id === id ? { ...item, ...dados } : item)); toast({ title: "Identificação de compra salva" }); }} />
                  <ListasDaConversa conversa={selected} listas={listas} onToggle={toggleLista} onCriar={criarLista} />
                  {/* Item 024: placar com motivo, semáforo da etapa e controle do bot nesta conversa. */}
                  <div className="flex flex-wrap items-center gap-2">
                    <SemaforoBadge semaforo={gam.dadosPorConversa[selected.id]?.semaforo} proximoPasso={gam.dadosPorConversa[selected.id]?.proximoPasso} />
                    <PlacarBadge dados={gam.dadosPorConversa[selected.id]} />
                    <BotControle dados={gam.dadosPorConversa[selected.id]} onAssumir={assumirConversa} onDevolver={devolverAoBot} />
                    <ProximoPassoBotao dados={gam.dadosPorConversa[selected.id]} onSalvar={registrarProximoPasso} />
                  </div>
                  {gam.dadosPorConversa[selected.id]?.proximoPasso && (
                    <p className="text-[11px] text-emerald-700">Próximo passo: {gam.dadosPorConversa[selected.id].proximoPasso.descricao}</p>
                  )}
                </div>
                <div className="flex-1 space-y-3 overflow-y-auto bg-[#f4f5f1] px-4 py-5 md:px-7" style={{ maxHeight: 440 }}>
                  {messages.length === 0 && <div className="mx-auto max-w-sm rounded-xl bg-white p-4 text-center text-sm text-slate-500 shadow-sm">Nenhuma mensagem ainda. Envie um texto ou use um template aprovado pela Meta.</div>}
                  {messages.map((message) => (
                    <div key={message.id} className={"flex " + (message.direcao === "enviada" ? "justify-end" : "justify-start")}>
                      <div className={"max-w-[80%] rounded-2xl px-4 py-2.5 shadow-sm " + (message.direcao === "enviada" ? "rounded-br-md bg-[#dcf8c6]" : "rounded-bl-md bg-white")}>
                        {message.tipo === "template" && <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">Template WhatsApp</p>}
                        {/* Item 024C: quem falou por nós — bot ou dono */}
                        {message.direcao === "enviada" && (
                          <p className={"mb-1 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wide " + (message.origem === "respondedor_ia" ? "text-violet-600" : "text-slate-500")}>
                            {message.origem === "respondedor_ia" ? "bot" : "dono"}
                            {message.origem === "respondedor_ia" && me?.role === "admin" && (
                              <button onClick={() => setCorrigindo(message)} className="rounded border border-violet-300 px-1.5 py-0.5 normal-case tracking-normal text-violet-700 hover:bg-violet-50">Corrigir</button>
                            )}
                          </p>
                        )}
                        <p className="whitespace-pre-wrap text-sm text-slate-800">{message.conteudo}</p>
                        <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-500">{formatTime(message.created_date)} {message.direcao === "enviada" && <StatusIcon status={message.status} />}</div>
                        {message.erro && <p className="mt-1 text-[10px] text-red-600">{message.erro}</p>}
                      </div>
                    </div>
                  ))}
                  <div ref={scrollRef} />
                </div>
                <div className="border-t border-slate-200 bg-white p-3">
                  <div className="mb-2 flex items-center gap-2">
                    <Button variant="outline" size="sm" className="h-8 gap-1.5 border-emerald-200 text-emerald-700 hover:bg-emerald-50" onClick={() => setTemplatePickerOpen(true)}><FileText className="h-3.5 w-3.5" />Templates</Button>
                    {!status?.configured && <span className="text-xs text-amber-700">Conecte o WhatsApp para enviar mensagens.</span>}
                  </div>
                  <div className="flex items-end gap-2">
                    <Textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(); } }} placeholder="Digite uma mensagem..." className="min-h-[48px] resize-none border-slate-200" rows={2} />
                    <Button onClick={() => sendMessage()} disabled={sending || !draft.trim()} className="h-12 w-12 shrink-0 bg-emerald-600 p-0 hover:bg-emerald-700">{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}</Button>
                  </div>
                </div>
              </section>
            )}
          </div>
        </TabsContent>

        <TabsContent value="funil" className="mt-0 space-y-3">
          {/* Item 029: o funil usa o mesmo filtro por lista da aba Conversas. */}
          {usaListas && <FiltroListas listas={listas} conversas={conversations} valor={filtroLista} onChange={setFiltroLista} />}
          <FunilBoard
            conversas={filtroLista === "todas" ? conversations : conversations.filter((item) => filtroLista === "sem_lista" ? !(item.listas || []).some((id) => listasPorId[id]) : (item.listas || []).includes(filtroLista))}
            etapas={etapas}
            orcInfo={orcInfo}
            agora={agora}
            nomeContato={contactName}
            nomeTelefone={contactPhone}
            onAbrir={(id) => { setSelectedId(id); setTab("conversas"); }}
            onMover={updateStage}
          />
        </TabsContent>

        <TabsContent value="gamificacao" className="mt-0">
          <GamificacaoTab
            gam={{ ...gam, salvarConfig: salvarConfigGamificacao, registrarProximoPasso }}
            nomeContato={contactName}
            nomeTelefone={contactPhone}
            onAbrirConversa={(id) => { setSelectedId(id); setTab("conversas"); }}
          />
        </TabsContent>

        <TabsContent value="templates" className="mt-0 space-y-4">
          <Card className="border-slate-200 shadow-none"><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5"><div><h2 className="font-semibold text-slate-900">Templates e mensagens rápidas</h2><p className="mt-1 text-sm text-slate-500">Mensagens rápidas para agilizar o atendimento. Sem aprovação prévia e sem janela de 24 horas — o modelo entra como rascunho para você revisar antes de enviar.</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={syncTemplates} disabled={syncing || !status?.configured}><RefreshCw className={"mr-2 h-4 w-4 " + (syncing ? "animate-spin" : "")} />Atualizar modelos</Button><Button onClick={() => setTemplateOpen(true)} className="bg-emerald-600 hover:bg-emerald-700"><Plus className="mr-2 h-4 w-4" />Novo template</Button></div></CardContent></Card>
          {templates.length === 0 ? <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center"><FileText className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-3 font-medium text-slate-700">Nenhum template cadastrado.</p><p className="mt-1 text-sm text-slate-500">Crie uma mensagem rápida para reaproveitar nas negociações do dia a dia.</p></div> : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{templates.map((template) => <Card key={template.id} className="border-slate-200 shadow-none"><CardContent className="space-y-3 p-4"><div className="flex items-start justify-between gap-2"><div><h3 className="font-semibold text-slate-900">{template.titulo || template.nome}</h3><p className="mt-0.5 text-xs text-slate-400">{template.idioma || "pt_BR"} · {template.categoria || "LOCAL"}</p></div><Badge className={template.status === "APPROVED" ? "bg-emerald-100 text-emerald-700" : template.status === "LOCAL" ? "bg-blue-100 text-blue-700" : "bg-amber-100 text-amber-700"}>{template.status === "APPROVED" ? "Aprovado Meta" : template.status === "LOCAL" ? "Mensagem rápida" : template.status}</Badge></div><p className="line-clamp-4 min-h-[60px] whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{template.conteudo}</p><div className="flex items-center justify-between"><Button variant="outline" size="sm" onClick={() => applyTemplate(template)}><Send className="mr-1.5 h-3.5 w-3.5" />Usar</Button><Button variant="ghost" size="icon" onClick={() => archiveTemplate(template)} title="Remover template"><Trash2 className="h-4 w-4 text-slate-400" /></Button></div></CardContent></Card>)}</div>
          )}
        </TabsContent>

        <TabsContent value="configuracao" className="mt-0 space-y-4">
          <ConfigEtapas etapas={etapas} onCriar={criarEtapa} onEditar={editarEtapa} onExcluir={excluirEtapa} onMover={moverEtapa} />
          <Card className="border-emerald-200 bg-emerald-50 shadow-none"><CardContent className="p-5"><div className="flex items-start gap-3"><Smartphone className="mt-0.5 h-5 w-5 text-emerald-700" /><div className="min-w-0 flex-1"><p className="font-semibold text-emerald-900">Webhook do CRM PlaceFit</p><p className="mt-1 text-sm text-emerald-800">Esta é a URL que o servidor WAHA chama a cada mensagem. O botão <strong>Conectar sessão</strong> abaixo já a cadastra sozinho — copie apenas se for configurar o WAHA na mão.</p><div className="mt-3 flex flex-wrap items-center gap-2"><code className="break-all rounded-lg bg-white px-3 py-2 text-xs text-slate-700">{webhookUrl}</code><Button size="sm" variant="outline" onClick={() => { navigator.clipboard.writeText(webhookUrl); toast({ title: "URL copiada" }); }}><Copy className="mr-1.5 h-3.5 w-3.5" />Copiar</Button></div></div></div></CardContent></Card>
          {ownerId === me?.id ? <WhatsAppSetup userId={ownerId} userType={me?.role === "admin" ? "admin" : "revendedor"} /> : <Card className="border-slate-200 shadow-none"><CardContent className="p-5"><p className="font-medium text-slate-800">Conta selecionada: {accounts.find((account) => account.id === ownerId)?.name}</p><p className="mt-2 text-sm text-slate-500">A conexão do WhatsApp é feita pelo próprio usuário em Atendente IA → WhatsApp, lendo o QR Code no celular. O administrador pode acompanhar conversas e enviar mensagens pelo CRM.</p><div className="mt-4 flex items-center gap-2"><Badge className={status?.configured ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}>{status?.configured ? "Credenciais configuradas" : "Credenciais pendentes"}</Badge>{status?.session_name && <span className="text-xs text-slate-500">Sessão: {status.session_name} · {status.session_status || "—"}</span>}</div></CardContent></Card>}
        </TabsContent>
      </Tabs>

      <Dialog open={newOpen} onOpenChange={setNewOpen}><DialogContent className="sm:max-w-lg"><DialogHeader><DialogTitle>Nova conversa WhatsApp</DialogTitle><DialogDescription>Escolha um cliente existente ou informe um novo contato.</DialogDescription></DialogHeader><div className="space-y-4 py-2"><div className="space-y-2"><Label>Cliente cadastrado</Label><Select value={newContact.cliente_id || "manual"} onValueChange={(value) => { const customer = customers.find((item) => item.id === value); setNewContact({ cliente_id: value === "manual" ? "" : value, nome: customer?.nome || "", telefone: customer?.telefone || "" }); }}><SelectTrigger><SelectValue placeholder="Selecionar cliente" /></SelectTrigger><SelectContent><SelectItem value="manual">Informar contato manualmente</SelectItem>{customers.filter((customer) => customer.telefone).map((customer) => <SelectItem key={customer.id} value={customer.id}>{customer.nome} · {formatPhone(customer.telefone)}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label>Nome do contato</Label><Input value={newContact.nome} onChange={(event) => setNewContact({ ...newContact, nome: event.target.value })} placeholder="Nome ou empresa" /></div><div className="space-y-2"><Label>WhatsApp</Label><Input value={newContact.telefone} onChange={(event) => setNewContact({ ...newContact, telefone: event.target.value })} placeholder="(37) 99999-9999" /></div><div className="flex justify-end gap-2 pt-2"><Button variant="outline" onClick={() => setNewOpen(false)}>Cancelar</Button><Button className="bg-emerald-600 hover:bg-emerald-700" onClick={createConversation}>Iniciar conversa</Button></div></div></DialogContent></Dialog>

      <Dialog open={templateOpen} onOpenChange={setTemplateOpen}><DialogContent className="sm:max-w-lg"><DialogHeader><DialogTitle>Nova mensagem rápida</DialogTitle><DialogDescription>Crie um texto reutilizável para conversas já abertas. Templates oficiais devem ser aprovados pela Meta.</DialogDescription></DialogHeader><div className="space-y-4 py-2"><div className="space-y-2"><Label>Título</Label><Input value={newTemplate.titulo} onChange={(event) => setNewTemplate({ ...newTemplate, titulo: event.target.value })} placeholder="Ex.: Primeiro contato comercial" /></div><div className="space-y-2"><Label>Mensagem</Label><Textarea value={newTemplate.conteudo} onChange={(event) => setNewTemplate({ ...newTemplate, conteudo: event.target.value })} placeholder="Olá! Somos da PlaceFit e gostaríamos de apresentar..." className="min-h-[130px]" /></div><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setTemplateOpen(false)}>Cancelar</Button><Button className="bg-emerald-600 hover:bg-emerald-700" onClick={createTemplate}>Salvar template</Button></div></div></DialogContent></Dialog>

      {corrigindo && <CorrigirLeo mensagem={corrigindo} mensagens={messages} conversaId={selected?.id || corrigindo.conversa_id} onClose={() => setCorrigindo(null)} />}
      <Dialog open={templatePickerOpen} onOpenChange={setTemplatePickerOpen}><DialogContent className="sm:max-w-xl"><DialogHeader><DialogTitle>Selecionar template</DialogTitle><DialogDescription>Escolha um modelo aprovado pela Meta ou uma mensagem rápida.</DialogDescription></DialogHeader><div className="max-h-[420px] space-y-2 overflow-y-auto py-2">{templates.length === 0 ? <div className="py-10 text-center"><FileText className="mx-auto h-8 w-8 text-slate-300" /><p className="mt-2 text-sm text-slate-500">Nenhum template disponível.</p><Button variant="link" onClick={() => { setTemplatePickerOpen(false); setTab("templates"); }}>Gerenciar templates</Button></div> : templates.map((template) => <button key={template.id} onClick={() => applyTemplate(template)} className="w-full rounded-xl border border-slate-200 p-3 text-left hover:border-emerald-300 hover:bg-emerald-50"><div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold text-slate-900">{template.titulo || template.nome}</p><Badge className={template.origem === "meta" ? "bg-emerald-100 text-emerald-700" : "bg-blue-100 text-blue-700"}>{template.origem === "meta" ? "Meta" : "Rápido"}</Badge></div><p className="mt-1 line-clamp-2 text-xs text-slate-500">{template.conteudo}</p></button>)}</div></DialogContent></Dialog>
    </div>
  );
}