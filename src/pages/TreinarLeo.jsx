import React, { useEffect, useMemo, useRef, useState } from "react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import {
  AlertTriangle, ArrowDown, ArrowUp, Bot, Check, ChevronDown, ChevronRight, Edit3, FlaskConical, GraduationCap, History,
  Loader2, Lock, MessageSquareWarning, Plus, RotateCcw, Rocket, Save, Send, Sparkles, Trash2, User, X
} from "lucide-react";

// Treinar o Léo V1 — SÓ ADMIN (todas as entidades Leo* têm RLS admin nas 4 operações; a função treinarLeo confere admin).
// Regras (rascunho) → Simular → Publicar. O respondedor do 8509 só lê a versão PUBLICADA.

const ESCOPOS = [
  { v: "geral", label: "Geral", cls: "bg-slate-100 text-slate-700", desc: "vale para cliente e gerente" },
  { v: "vendedor", label: "Vendedor", cls: "bg-emerald-100 text-emerald-800", desc: "Léo falando com cliente" },
  { v: "gerente", label: "Gerente", cls: "bg-sky-100 text-sky-800", desc: "Léo falando com o dono" },
  { v: "orcamento", label: "Orçamento", cls: "bg-amber-100 text-amber-800", desc: "leitura do pedido no modo gerente" },
];
const escopoDe = (v) => ESCOPOS.find((e) => e.v === v) || ESCOPOS[0];
const fmt = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const chamar = async (acao, dados = {}) => {
  try {
    const r = await base44.functions.invoke("treinarLeo", { acao, ...dados });
    return r.data;
  } catch (e) {
    throw new Error(e?.response?.data?.error || e.message);
  }
};

function EscopoBadge({ v }) {
  const e = escopoDe(v);
  return <Badge className={e.cls + " font-medium"}>{e.label}</Badge>;
}

function Contradicao({ c, onClose }) {
  if (!c) return null;
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="flex-1 space-y-1">
          <p className="font-semibold">{c.falhou ? "Checagem não rodou" : "Pode contradizer outra regra"}</p>
          <p>{c.explicacao}</p>
          {(c.regras || []).map((r) => <p key={r.id} className="rounded bg-white/70 p-2 text-xs"><EscopoBadge v={r.escopo} /> {r.texto}</p>)}
        </div>
        {onClose && <button onClick={onClose}><X className="h-4 w-4" /></button>}
      </div>
    </div>
  );
}

// ─── Aba Regras ───────────────────────────────────────────────────────────────
function AbaRegras({ estado, recarregar, toast }) {
  const [filtro, setFiltro] = useState("todas");
  const [form, setForm] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const [contradicao, setContradicao] = useState(null);
  const [historico, setHistorico] = useState(null);
  const [verTravas, setVerTravas] = useState(false);
  const [abertas, setAbertas] = useState({});
  const regras = estado?.regras || [];
  const instrucoes = useMemo(() => regras.filter((r) => r.tipo !== "trava").sort((a, b) => (a.ordem || 0) - (b.ordem || 0)), [regras]);
  const travas = regras.filter((r) => r.tipo === "trava");
  const visiveis = instrucoes.filter((r) => filtro === "todas" || r.escopo === filtro);
  const m = estado?.medidas;

  const salvar = async () => {
    setSalvando(true);
    try {
      const r = await chamar("salvarRegra", { regra: form });
      setForm(null);
      setContradicao(r.contradicao || null);
      toast({ title: "Regra salva no rascunho", description: "Só vale para clientes depois de publicar." });
      await recarregar();
    } catch (e) { toast({ title: "Erro ao salvar", description: e.message, variant: "destructive" }); }
    setSalvando(false);
  };
  const alternar = async (r) => {
    try { await chamar("alternarRegra", { id: r.id, ativa: r.ativa === false }); await recarregar(); }
    catch (e) { toast({ title: "Erro", description: e.message, variant: "destructive" }); }
  };
  const mover = async (r, dir) => {
    const i = instrucoes.findIndex((x) => x.id === r.id);
    const outro = instrucoes[i + dir];
    if (!outro) return;
    const a = Number(r.ordem) || 0, b = Number(outro.ordem) || 0;
    const ordens = a === b ? { [r.id]: b + dir } : { [r.id]: b, [outro.id]: a };
    try { await chamar("reordenar", { ordens }); await recarregar(); }
    catch (e) { toast({ title: "Erro", description: e.message, variant: "destructive" }); }
  };
  const apagar = async (r) => {
    if (!window.confirm("Apagar esta regra do rascunho? (fica no histórico; para clientes só muda depois de publicar)")) return;
    try { await chamar("apagarRegra", { id: r.id }); await recarregar(); }
    catch (e) { toast({ title: "Erro", description: e.message, variant: "destructive" }); }
  };
  const verHistorico = async (r) => {
    const h = await base44.entities.LeoRegraHistorico.filter({ regra_id: r.id }, "-alterada_em", 50);
    setHistorico({ regra: r, itens: h || [] });
  };
  const semear = async () => {
    try { const r = await chamar("semear"); toast({ title: `${r.criadas} regras criadas no rascunho` }); await recarregar(); }
    catch (e) { toast({ title: "Erro", description: e.message, variant: "destructive" }); }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-4">
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">Regras ativas (rascunho)</p><p className="text-2xl font-bold">{m?.ativas ?? 0}<span className="text-sm font-normal text-slate-400"> / 40</span></p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">Tamanho total</p><p className="text-2xl font-bold">{(m?.caracteres ?? 0).toLocaleString("pt-BR")}<span className="text-sm font-normal text-slate-400"> caracteres</span></p></CardContent></Card>
        <Card className="md:col-span-2"><CardContent className="p-4 text-xs text-slate-600">
          <p className="mb-1 text-slate-500">Por prompt (teto 8.000 cada)</p>
          <div className="flex flex-wrap gap-3">
            {["vendedor", "gerente", "orcamento"].map((k) => <span key={k}><EscopoBadge v={k} /> {(m?.porPrompt?.[k] ?? 0).toLocaleString("pt-BR")}</span>)}
          </div>
        </CardContent></Card>
      </div>
      {(m?.avisos || []).map((a) => <div key={a} className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-4 w-4" />{a} Prompt grande demais deixa o Léo pior: junte ou desligue regras.</div>)}
      <Contradicao c={contradicao} onClose={() => setContradicao(null)} />

      <div className="flex flex-wrap items-center gap-2">
        <Select value={filtro} onValueChange={setFiltro}>
          <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todas">Todos os escopos</SelectItem>
            {ESCOPOS.map((e) => <SelectItem key={e.v} value={e.v}>{e.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button onClick={() => setForm({ texto: "", escopo: filtro === "todas" ? "vendedor" : filtro, motivo: "" })} className="gap-1.5 bg-emerald-600 hover:bg-emerald-700"><Plus className="h-4 w-4" />Nova regra</Button>
        {regras.length === 0 && <Button variant="outline" onClick={semear} className="gap-1.5"><Sparkles className="h-4 w-4" />Trazer as regras que já valem hoje</Button>}
      </div>

      <div className="space-y-2">
        {visiveis.length === 0 && <p className="py-8 text-center text-sm text-slate-500">Nenhuma regra aqui.</p>}
        {visiveis.map((r) => {
          const aberta = abertas[r.id];
          const longa = String(r.texto).length > 280;
          return (
            <Card key={r.id} className={r.ativa === false ? "opacity-60" : ""}>
              <CardContent className="flex gap-3 p-3">
                <div className="flex flex-col gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => mover(r, -1)} title="Subir"><ArrowUp className="h-3.5 w-3.5" /></Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => mover(r, 1)} title="Descer"><ArrowDown className="h-3.5 w-3.5" /></Button>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <EscopoBadge v={r.escopo} /> <span>v{r.versao || 1}</span>
                    {r.correcao_id && <Badge variant="outline">veio de correção</Badge>}
                    {r.ativa === false && <Badge variant="outline">desligada</Badge>}
                  </div>
                  <p className={"whitespace-pre-wrap text-sm text-slate-800 " + (longa && !aberta ? "line-clamp-4" : "")}>{r.texto}</p>
                  {longa && <button className="mt-1 text-xs text-emerald-700" onClick={() => setAbertas({ ...abertas, [r.id]: !aberta })}>{aberta ? "mostrar menos" : "mostrar tudo"}</button>}
                  {r.motivo && <p className="mt-1 text-xs italic text-slate-500">Motivo: {r.motivo}</p>}
                </div>
                <div className="flex flex-col items-end gap-2">
                  <Switch checked={r.ativa !== false} onCheckedChange={() => alternar(r)} />
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setForm({ id: r.id, texto: r.texto, escopo: r.escopo, motivo: r.motivo || "" })} title="Editar"><Edit3 className="h-3.5 w-3.5" /></Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => verHistorico(r)} title="Histórico"><History className="h-3.5 w-3.5" /></Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-red-600" onClick={() => apagar(r)} title="Apagar"><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {travas.length > 0 && (
        <Card>
          <CardHeader className="cursor-pointer p-4" onClick={() => setVerTravas(!verTravas)}>
            <CardTitle className="flex items-center gap-2 text-sm">{verTravas ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}<Lock className="h-4 w-4" />Travas de código ({travas.length}) — garantidas pelo sistema, não entram no prompt e não se desligam aqui</CardTitle>
          </CardHeader>
          {verTravas && <CardContent className="space-y-2 p-4 pt-0">
            {travas.filter((r) => filtro === "todas" || r.escopo === filtro).map((r) => (
              <div key={r.id} className="rounded-lg border bg-slate-50 p-3 text-sm">
                <div className="mb-1"><EscopoBadge v={r.escopo} /></div>
                <p className="text-slate-800">{r.texto}</p>
                <p className="mt-1 text-xs text-slate-500">{r.motivo}</p>
              </div>
            ))}
          </CardContent>}
        </Card>
      )}

      <Dialog open={Boolean(form)} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader><DialogTitle>{form?.id ? "Editar regra" : "Nova regra"}</DialogTitle><DialogDescription>Vai para o rascunho. Clientes só veem depois de publicar.</DialogDescription></DialogHeader>
          {form && <div className="space-y-3">
            <div><Label>Texto (como vai no prompt)</Label><Textarea rows={8} value={form.texto} onChange={(e) => setForm({ ...form, texto: e.target.value })} placeholder="- Ex.: Quando o cliente pedir desconto, diga que vai confirmar com o time." /></div>
            <div className="grid gap-3 md:grid-cols-2">
              <div><Label>Escopo</Label>
                <Select value={form.escopo} onValueChange={(v) => setForm({ ...form, escopo: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{ESCOPOS.map((e) => <SelectItem key={e.v} value={e.v}>{e.label} — {e.desc}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Motivo</Label><Input value={form.motivo} onChange={(e) => setForm({ ...form, motivo: e.target.value })} placeholder="Por que essa regra existe" /></div>
            </div>
            <p className="text-xs text-slate-500">{form.texto.length} caracteres. Ao salvar, a IA confere se ela contradiz outra regra ativa.</p>
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setForm(null)}>Cancelar</Button><Button onClick={salvar} disabled={salvando || !form.texto.trim()} className="gap-1.5">{salvando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Salvar no rascunho</Button></div>
          </div>}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(historico)} onOpenChange={(o) => !o && setHistorico(null)}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>Histórico da regra</DialogTitle><DialogDescription>Cada linha é como a regra estava ANTES da mudança.</DialogDescription></DialogHeader>
          {historico?.itens.length === 0 && <p className="text-sm text-slate-500">Sem histórico.</p>}
          {historico?.itens.map((h) => (
            <div key={h.id} className="rounded-lg border p-3 text-sm">
              <p className="mb-1 text-xs text-slate-500">{fmt(h.alterada_em)} · {h.acao} · v{h.versao} · {h.alterada_por} · <EscopoBadge v={h.escopo} /> {h.ativa === false ? "(desligada)" : ""}</p>
              <p className="whitespace-pre-wrap">{h.texto}</p>
            </div>
          ))}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Aba Correções ────────────────────────────────────────────────────────────
function AbaCorrecoes({ recarregarEstado, toast }) {
  const [lista, setLista] = useState([]);
  const [status, setStatus] = useState("pendente");
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState("");
  const [edicao, setEdicao] = useState({});
  const [contradicao, setContradicao] = useState(null);

  const carregar = async () => {
    setCarregando(true);
    try { setLista((await base44.entities.LeoCorrecao.filter({ status }, "-created_date", 100)) || []); }
    catch (e) { toast({ title: "Erro", description: e.message, variant: "destructive" }); }
    setCarregando(false);
  };
  useEffect(() => { carregar(); }, [status]);

  const propor = async (c) => {
    setOcupado(c.id);
    try { await chamar("proporRegra", { correcao_id: c.id }); await carregar(); }
    catch (e) { toast({ title: "Erro na proposta", description: e.message, variant: "destructive" }); }
    setOcupado("");
  };
  const aprovar = async (c) => {
    setOcupado(c.id);
    const ed = edicao[c.id] || {};
    try {
      const r = await chamar("aprovarCorrecao", { correcao_id: c.id, texto: ed.texto ?? c.proposta_texto, escopo: ed.escopo ?? c.escopo });
      setContradicao(r.contradicao || null);
      toast({ title: "Virou regra no rascunho", description: "Teste na aba Simular e publique quando quiser." });
      await carregar(); await recarregarEstado();
    } catch (e) { toast({ title: "Erro", description: e.message, variant: "destructive" }); }
    setOcupado("");
  };
  const descartar = async (c) => {
    setOcupado(c.id);
    try { await chamar("descartarCorrecao", { correcao_id: c.id }); await carregar(); await recarregarEstado(); }
    catch (e) { toast({ title: "Erro", description: e.message, variant: "destructive" }); }
    setOcupado("");
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="pendente">Pendentes</SelectItem><SelectItem value="aprovada">Aprovadas</SelectItem><SelectItem value="descartada">Descartadas</SelectItem></SelectContent>
        </Select>
        <p className="text-xs text-slate-500">As correções nascem no CRM: botão "Corrigir" em cada resposta do bot. Nada vira regra sozinho.</p>
      </div>
      <Contradicao c={contradicao} onClose={() => setContradicao(null)} />
      {carregando && <Loader2 className="mx-auto h-6 w-6 animate-spin text-slate-400" />}
      {!carregando && lista.length === 0 && <p className="py-8 text-center text-sm text-slate-500">Nenhuma correção {status}.</p>}
      {lista.map((c) => {
        const ed = edicao[c.id] || {};
        return (
          <Card key={c.id}>
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500"><EscopoBadge v={c.escopo} /> {fmt(c.created_date)} · {c.criada_por}</div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-lg bg-red-50 p-3"><p className="mb-1 text-xs font-semibold text-red-700">O Léo respondeu</p><p className="whitespace-pre-wrap text-sm">{c.resposta_original}</p></div>
                <div className="rounded-lg bg-emerald-50 p-3"><p className="mb-1 text-xs font-semibold text-emerald-700">Como deveria ser</p><p className="whitespace-pre-wrap text-sm">{c.resposta_certa}</p></div>
              </div>
              {c.status === "pendente" && (c.proposta_texto ? (
                <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50 p-3">
                  <p className="text-xs font-semibold text-violet-700">Proposta da IA ({c.proposta_tipo === "exemplo" ? "exemplo" : "regra"}) — edite se quiser</p>
                  <Textarea rows={3} value={ed.texto ?? c.proposta_texto} onChange={(e) => setEdicao({ ...edicao, [c.id]: { ...ed, texto: e.target.value } })} className="bg-white" />
                  {c.proposta_motivo && <p className="text-xs italic text-violet-800">{c.proposta_motivo}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    <Select value={ed.escopo ?? c.escopo} onValueChange={(v) => setEdicao({ ...edicao, [c.id]: { ...ed, escopo: v } })}>
                      <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
                      <SelectContent>{ESCOPOS.map((e) => <SelectItem key={e.v} value={e.v}>{e.label}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button onClick={() => aprovar(c)} disabled={ocupado === c.id} className="gap-1.5 bg-emerald-600 hover:bg-emerald-700">{ocupado === c.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Aprovar (vira rascunho)</Button>
                    <Button variant="outline" onClick={() => propor(c)} disabled={ocupado === c.id} className="gap-1.5"><Sparkles className="h-4 w-4" />Propor de novo</Button>
                    <Button variant="ghost" onClick={() => descartar(c)} disabled={ocupado === c.id} className="text-red-600">Descartar</Button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Button onClick={() => propor(c)} disabled={ocupado === c.id} className="gap-1.5">{ocupado === c.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Pedir proposta de regra</Button>
                  <Button variant="ghost" onClick={() => descartar(c)} disabled={ocupado === c.id} className="text-red-600">Descartar</Button>
                </div>
              ))}
              {c.status === "aprovada" && <p className="text-xs text-emerald-700">Virou regra no rascunho em {fmt(c.decidida_em)}.</p>}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

// ─── Aba Simular ──────────────────────────────────────────────────────────────
function AbaSimular({ toast }) {
  const [modo, setModo] = useState("cliente");
  const [msgs, setMsgs] = useState([]); // {de, texto, efeitos?, pesaram?, silencio?, caminho?}
  const [estado, setEstado] = useState({});
  const [texto, setTexto] = useState("");
  const [rodando, setRodando] = useState(false);
  const [casos, setCasos] = useState([]);
  const fim = useRef(null);

  const carregarCasos = async () => setCasos((await base44.entities.LeoCasoTeste.list("-created_date", 50)) || []);
  useEffect(() => { carregarCasos(); }, []);
  useEffect(() => { fim.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs]);

  const recomecar = (novoModo = modo) => { setModo(novoModo); setMsgs([]); setEstado({}); };
  const enviar = async () => {
    const t = texto;
    const conversa = [...msgs, { de: "pessoa", texto: t }];
    setMsgs(conversa); setTexto(""); setRodando(true);
    try {
      const r = await chamar("simular", { modo, mensagens: conversa.map((m) => ({ de: m.de, texto: m.texto })), estado });
      setEstado(r.estado || {});
      setMsgs([...conversa, { de: "leo", texto: r.resposta, efeitos: r.efeitos, pesaram: r.pesaram, silencio: r.silencio, caminho: r.caminho }]);
    } catch (e) {
      toast({ title: "Simulação falhou", description: e.message, variant: "destructive" });
      setMsgs(msgs);
      setTexto(t);
    }
    setRodando(false);
  };
  const [nomeCaso, setNomeCaso] = useState(null); // null = fechado
  const salvarCaso = async () => {
    const titulo = (nomeCaso || "").trim();
    if (!titulo) return;
    const me = await base44.auth.me();
    await base44.entities.LeoCasoTeste.create({ titulo, modo, mensagens: msgs.map((m) => ({ de: m.de, texto: m.texto })), criado_por: me?.email || "" });
    toast({ title: "Caso salvo", description: "A execução automática dos casos fica para a V2." });
    setNomeCaso(null);
    carregarCasos();
  };
  const abrirCaso = (c) => { setModo(c.modo); setEstado({}); setMsgs((c.mensagens || []).map((m) => ({ de: m.de, texto: m.texto }))); };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={modo} onValueChange={(v) => recomecar(v)}>
              <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="cliente">Eu sou um cliente</SelectItem><SelectItem value="gerente">Eu sou o dono (modo gerente)</SelectItem></SelectContent>
            </Select>
            <Button variant="outline" onClick={() => recomecar()} className="gap-1.5"><RotateCcw className="h-4 w-4" />Recomeçar</Button>
            {nomeCaso === null ? (
              <Button variant="outline" onClick={() => setNomeCaso(msgs.find((m) => m.de === "pessoa")?.texto?.slice(0, 50) || "")} disabled={!msgs.length} className="gap-1.5"><Save className="h-4 w-4" />Salvar como caso de teste</Button>
            ) : (
              <div className="flex items-center gap-1.5">
                <Input autoFocus value={nomeCaso} onChange={(e) => setNomeCaso(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") salvarCaso(); if (e.key === "Escape") setNomeCaso(null); }} placeholder="Nome do caso de teste" className="h-9 w-56" aria-label="Nome do caso de teste" />
                <Button onClick={salvarCaso} disabled={!nomeCaso.trim()} className="gap-1.5"><Save className="h-4 w-4" />Salvar</Button>
                <Button variant="ghost" onClick={() => setNomeCaso(null)}>Cancelar</Button>
              </div>
            )}
          </div>
          <div className="rounded-lg border border-violet-200 bg-violet-50 p-2 text-xs text-violet-900">
            <FlaskConical className="mr-1 inline h-3.5 w-3.5" />SIMULAÇÃO com as regras do <b>rascunho</b> (inclui as publicadas). Nunca envia WhatsApp e nunca grava Cliente, orçamento ou conversa: lê o catálogo e o CRM reais, e o que seria gravado aparece marcado SIMULAÇÃO.
          </div>
          <div className="max-h-[520px] min-h-[300px] space-y-3 overflow-y-auto rounded-lg bg-[#f4f5f1] p-4">
            {msgs.length === 0 && <p className="py-12 text-center text-sm text-slate-500">Digite a mensagem como {modo === "cliente" ? "um cliente" : "o dono"} mandaria no WhatsApp.</p>}
            {msgs.map((m, i) => (
              <div key={i} className={"flex " + (m.de === "pessoa" ? "justify-start" : "justify-end")}>
                <div className={"max-w-[85%] rounded-2xl px-4 py-2.5 shadow-sm " + (m.de === "pessoa" ? "rounded-bl-md bg-white" : "rounded-br-md bg-[#dcf8c6]")}>
                  <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{m.de === "pessoa" ? <><User className="h-3 w-3" />{modo === "cliente" ? "cliente" : "dono"}</> : <><Bot className="h-3 w-3" />Léo · simulação{m.caminho ? " · " + m.caminho : ""}</>}</p>
                  {m.silencio ? <p className="text-sm italic text-slate-600">(sem resposta) {m.silencio}</p> : <p className="whitespace-pre-wrap text-sm text-slate-800">{m.texto || (m.de === "pessoa" ? "(mensagem vazia)" : "")}</p>}
                  {(m.efeitos || []).length > 0 && <div className="mt-2 space-y-1">{m.efeitos.map((e, k) => <p key={k} className="rounded bg-violet-100 px-2 py-1 text-[11px] text-violet-900">{e}</p>)}</div>}
                  {(m.pesaram || []).length > 0 && (
                    <details className="mt-2 text-[11px] text-slate-600">
                      <summary className="cursor-pointer">Regras que pesaram ({m.pesaram.length}) — indicação da IA</summary>
                      {m.pesaram.map((p, k) => <div key={k} className="mt-1 rounded bg-white/70 p-1.5"><EscopoBadge v={p.escopo} /> <span className="font-medium">{p.como}</span><p className="line-clamp-2 text-slate-500">{p.texto}</p></div>)}
                    </details>
                  )}
                </div>
              </div>
            ))}
            {rodando && <div className="flex justify-end"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>}
            <div ref={fim} />
          </div>
          <div className="flex items-end gap-2">
            <Textarea value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!rodando) enviar(); } }} rows={2} placeholder="Digite ou cole a mensagem (Enter envia, Shift+Enter quebra linha). Pode enviar vazio para testar mensagem sem conteúdo." className="resize-none" />
            <Button onClick={enviar} disabled={rodando} className="h-12 w-12 shrink-0 bg-emerald-600 p-0 hover:bg-emerald-700">{rodando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}</Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="p-4"><CardTitle className="text-sm">Casos de teste salvos</CardTitle></CardHeader>
        <CardContent className="space-y-1 p-4 pt-0">
          {casos.length === 0 && <p className="text-xs text-slate-500">Nenhum ainda.</p>}
          {casos.map((c) => <button key={c.id} onClick={() => abrirCaso(c)} className="block w-full rounded-lg border p-2 text-left text-xs hover:bg-slate-50"><span className="font-medium">{c.titulo}</span><span className="block text-slate-500">{c.modo} · {(c.mensagens || []).length} msgs</span></button>)}
          <p className="pt-2 text-[11px] text-slate-400">Abrir um caso carrega a conversa; envie de novo a última mensagem para rodar. Rodar todos sozinho: V2.</p>
        </CardContent>
      </Card>
    </div>
  );
}

// ─── Aba Publicar ─────────────────────────────────────────────────────────────
function AbaPublicar({ estado, recarregar, toast }) {
  const [conf, setConf] = useState("");
  const [rodando, setRodando] = useState(false);
  const [volta, setVolta] = useState(null);
  const [confVolta, setConfVolta] = useState("");
  const diff = estado?.diff || [];

  const publicar = async () => {
    setRodando(true);
    try { const r = await chamar("publicar", { confirmacao: conf }); toast({ title: `Versão ${r.versao} publicada`, description: "O Léo do 8509 passa a usar estas regras em até 1 minuto." }); setConf(""); await recarregar(); }
    catch (e) { toast({ title: "Não publicou", description: e.message, variant: "destructive" }); }
    setRodando(false);
  };
  const voltar = async () => {
    setRodando(true);
    try { const r = await chamar("voltar", { versao: volta.versao, confirmacao: confVolta }); toast({ title: `Voltou para a v${volta.versao}`, description: `Publicada como v${r.versao}.` }); setVolta(null); setConfVolta(""); await recarregar(); }
    catch (e) { toast({ title: "Não voltou", description: e.message, variant: "destructive" }); }
    setRodando(false);
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <p className="text-sm">{estado?.publicada
            ? <>No ar: <b>versão {estado.publicada.versao}</b>, publicada em {fmt(estado.publicada.publicada_em)} por {estado.publicada.publicada_por}.</>
            : <>Nenhuma versão publicada: o Léo usa o <b>prompt fixo do código</b> (o de antes da V1).</>}</p>
          <p className="text-xs text-slate-500">Travas de sempre continuam valendo: RESPONDEDOR_ATIVO, allowlist, teto de respostas por hora e botão Atendente IA. Publicar regras não liga nenhuma delas.</p>
          <div>
            <p className="mb-1 text-sm font-semibold">O que muda se publicar agora ({diff.length})</p>
            {diff.length === 0 ? <p className="text-sm text-slate-500">Nada: o rascunho é igual ao publicado.</p>
              : <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{diff.join("\n")}</pre>}
          </div>
          {diff.length > 0 && <div className="flex flex-wrap items-end gap-2">
            <div><Label>Para publicar, digite <b>publica</b></Label><Input value={conf} onChange={(e) => setConf(e.target.value)} className="w-56" placeholder="publica" /></div>
            <Button onClick={publicar} disabled={rodando || conf.trim().toLowerCase() !== "publica"} className="gap-1.5 bg-red-600 hover:bg-red-700">{rodando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}Publicar regras</Button>
          </div>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="p-4"><CardTitle className="text-sm">Versões publicadas (cada uma é um ponto de restauração)</CardTitle></CardHeader>
        <CardContent className="space-y-2 p-4 pt-0">
          {(estado?.publicacoes || []).length === 0 && <p className="text-sm text-slate-500">Nenhuma ainda.</p>}
          {(estado?.publicacoes || []).map((p) => (
            <details key={p.id} className="rounded-lg border p-3 text-sm">
              <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                <b>v{p.versao}</b> {fmt(p.publicada_em)} · {p.publicada_por} · {p.total} regras ativas {p.origem === "volta" && <Badge variant="outline">volta da v{p.volta_de}</Badge>}
                {p.versao !== estado?.publicada?.versao && <Button size="sm" variant="outline" className="ml-auto h-7 gap-1" onClick={(e) => { e.preventDefault(); setVolta(p); }}><RotateCcw className="h-3 w-3" />Voltar para a v{p.versao}</Button>}
              </summary>
              <pre className="mt-2 whitespace-pre-wrap text-xs text-slate-600">{p.diff}</pre>
            </details>
          ))}
        </CardContent>
      </Card>
      <Dialog open={Boolean(volta)} onOpenChange={(o) => !o && setVolta(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Voltar para a versão {volta?.versao}?</DialogTitle><DialogDescription>Publica a v{volta?.versao} de novo (como uma versão nova) e o rascunho volta a ficar igual a ela. Mudanças do rascunho que não estavam publicadas são desligadas (ficam no histórico de cada regra).</DialogDescription></DialogHeader>
          <Label>Digite <b>publica</b> para confirmar</Label>
          <Input value={confVolta} onChange={(e) => setConfVolta(e.target.value)} placeholder="publica" />
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setVolta(null)}>Cancelar</Button><Button onClick={voltar} disabled={rodando || confVolta.trim().toLowerCase() !== "publica"} className="bg-red-600 hover:bg-red-700">{rodando && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Voltar e publicar</Button></div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function TreinarLeo() {
  const { toast } = useToast();
  const [autorizado, setAutorizado] = useState(false);
  const [estado, setEstado] = useState(null);
  const [tab, setTab] = useState(new URLSearchParams(window.location.search).get("aba") || "regras");

  const recarregar = async () => {
    try { setEstado(await chamar("estado")); }
    catch (e) { toast({ title: "Erro ao carregar", description: e.message, variant: "destructive" }); }
  };
  useEffect(() => { (async () => {
    try {
      const me = await base44.auth.me();
      if (me?.role !== "admin") { window.location.href = "/Dashboard"; return; }
      setAutorizado(true);
      await recarregar();
    } catch { window.location.href = "/Dashboard"; }
  })(); }, []);

  if (!autorizado || !estado) return <div className="flex justify-center py-24"><Loader2 className="h-8 w-8 animate-spin text-slate-400" /></div>;
  const mudancas = (estado.diff || []).filter((l) => !l.startsWith("Primeira publicação")).length;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><GraduationCap className="h-6 w-6 text-emerald-600" />Treinar o Léo</h1>
          <p className="text-sm text-slate-500">Respondedor do WhatsApp 8509 (cliente e modo gerente). Rascunho → Simular → Publicar.</p>
        </div>
        <div className="text-right text-xs">
          <p>{estado.publicada ? <>No ar: <b>v{estado.publicada.versao}</b></> : <>No ar: <b>prompt fixo</b> (nada publicado)</>}</p>
          {mudancas > 0 && <button className="text-amber-700 underline" onClick={() => setTab("publicar")}>{mudancas} mudança(s) no rascunho não publicada(s)</button>}
        </div>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="regras">Regras</TabsTrigger>
          <TabsTrigger value="correcoes" className="gap-1"><MessageSquareWarning className="h-3.5 w-3.5" />Correções{estado.pendentes > 0 && <Badge className="ml-1 h-5 bg-red-600 px-1.5">{estado.pendentes}</Badge>}</TabsTrigger>
          <TabsTrigger value="simular" className="gap-1"><FlaskConical className="h-3.5 w-3.5" />Simular</TabsTrigger>
          <TabsTrigger value="publicar" className="gap-1"><Rocket className="h-3.5 w-3.5" />Publicar</TabsTrigger>
        </TabsList>
        <TabsContent value="regras"><AbaRegras estado={estado} recarregar={recarregar} toast={toast} /></TabsContent>
        <TabsContent value="correcoes"><AbaCorrecoes recarregarEstado={recarregar} toast={toast} /></TabsContent>
        <TabsContent value="simular"><AbaSimular toast={toast} /></TabsContent>
        <TabsContent value="publicar"><AbaPublicar estado={estado} recarregar={recarregar} toast={toast} /></TabsContent>
      </Tabs>
    </div>
  );
}
