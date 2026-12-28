import React, { useEffect, useState } from "react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { ClipboardList, Save } from "lucide-react";

const COMPONENTES = ["Tijolinhos / contrapesos", "Buchas", "Guias", "Puxadores", "Polias", "Estruturas metálicas", "Outros"];
const PERFIS = [
  ["fabricante_maquinas", "Fabricante de máquinas"],
  ["revenda", "Revenda / loja fitness"],
  ["distribuidor", "Distribuidor / atacadista"],
  ["academia_rede", "Academia / rede"],
  ["montadora", "Montadora de academias"],
  ["outro", "Outro perfil"]
];

export default function IdentificacaoCompra({ conversa, onSaved }) {
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setForm({
      perfil_negocio: conversa?.perfil_negocio || "",
      maquinas_fabricadas: conversa?.maquinas_fabricadas || "",
      componentes_interesse: conversa?.componentes_interesse || [],
      componentes_outros: conversa?.componentes_outros || "",
      especificacoes_compra: conversa?.especificacoes_compra || "",
      modelo_fornecimento: conversa?.modelo_fornecimento || "nao_identificado",
      volume_frequencia_compra: conversa?.volume_frequencia_compra || "",
      status_identificacao: conversa?.status_identificacao || "nao_iniciado"
    });
  }, [conversa?.id]);
  if (!conversa?.id) return null;
  const set = (key, value) => setForm((old) => ({ ...old, [key]: value }));
  const toggle = (item) => set("componentes_interesse", form.componentes_interesse.includes(item)
    ? form.componentes_interesse.filter((x) => x !== item)
    : [...form.componentes_interesse, item]);
  async function salvar() {
    setSaving(true);
    try {
      await base44.entities.CRMConversa.update(conversa.id, form);
      onSaved?.(conversa.id, form);
    } finally {
      setSaving(false);
    }
  }
  const statusLabel = { nao_iniciado: "Não iniciado", em_identificacao: "Em identificação", identificado: "Identificado", sem_fit: "Sem aderência" };
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2"><ClipboardList className="h-4 w-4 text-emerald-700" /><div><p className="text-sm font-semibold text-slate-900">Identificação de compra</p><p className="text-[11px] text-slate-500">Registre o que essa empresa realmente utiliza.</p></div></div>
        <Badge variant="outline">{statusLabel[form.status_identificacao] || "Não iniciado"}</Badge>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label>Perfil do negócio</Label><Select value={form.perfil_negocio || "nao_definido"} onValueChange={(v) => set("perfil_negocio", v === "nao_definido" ? "" : v)}><SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger><SelectContent><SelectItem value="nao_definido">Não identificado</SelectItem>{PERFIS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1"><Label>Andamento</Label><Select value={form.status_identificacao || "nao_iniciado"} onValueChange={(v) => set("status_identificacao", v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="nao_iniciado">Não iniciado</SelectItem><SelectItem value="em_identificacao">Em identificação</SelectItem><SelectItem value="identificado">Identificado</SelectItem><SelectItem value="sem_fit">Sem aderência</SelectItem></SelectContent></Select></div>
      </div>
      <div className="space-y-1"><Label>Quais máquinas fabrica ou comercializa?</Label><Input value={form.maquinas_fabricadas || ""} onChange={(e) => set("maquinas_fabricadas", e.target.value)} placeholder="Ex.: musculação, crossover, leg press..." /></div>
      <div className="space-y-2"><Label>Componentes que utiliza ou compra</Label><div className="grid grid-cols-2 gap-2">{COMPONENTES.map((item) => <label key={item} className="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={(form.componentes_interesse || []).includes(item)} onChange={() => toggle(item)} className="rounded border-slate-300" />{item}</label>)}</div></div>
      <div className="space-y-1"><Label>Outros componentes</Label><Input value={form.componentes_outros || ""} onChange={(e) => set("componentes_outros", e.target.value)} placeholder="Descreva outros itens específicos" /></div>
      <div className="space-y-1"><Label>Especificações técnicas</Label><Textarea value={form.especificacoes_compra || ""} onChange={(e) => set("especificacoes_compra", e.target.value)} placeholder="Medidas, peso, material, desenho, padrão, encaixe..." rows={3} /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label>Como obtém os componentes?</Label><Select value={form.modelo_fornecimento || "nao_identificado"} onValueChange={(v) => set("modelo_fornecimento", v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="compra_terceiros">Compra de terceiros</SelectItem><SelectItem value="fabricacao_propria">Fabrica internamente</SelectItem><SelectItem value="misto">Misto</SelectItem><SelectItem value="nao_identificado">Ainda não identificado</SelectItem></SelectContent></Select></div>
        <div className="space-y-1"><Label>Volume e frequência</Label><Input value={form.volume_frequencia_compra || ""} onChange={(e) => set("volume_frequencia_compra", e.target.value)} placeholder="Ex.: 300 kg/mês, compra trimestral..." /></div>
      </div>
      <div className="flex justify-end"><Button size="sm" onClick={salvar} disabled={saving} className="bg-emerald-600 hover:bg-emerald-700"><Save className="mr-2 h-4 w-4" />{saving ? "Salvando..." : "Salvar identificação"}</Button></div>
    </div>
  );
}
