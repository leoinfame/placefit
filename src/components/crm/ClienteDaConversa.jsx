// 16/12/2026 (pedido do Sr. Leo): a conversa do CRM mostra o cadastro do cliente (Meus Clientes)
// e os orçamentos/vendas dele, com link que abre o orçamento direto. Quando a conversa ainda não
// tem cliente, deixa vincular a um cadastro existente (busca por nome, telefone ou CPF/CNPJ).
import React, { useEffect, useMemo, useState } from "react";
import { base44 } from "@/api/base44Client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createPageUrl } from "@/utils";
import { FileText, Link2, ShoppingCart, UserRound, X } from "lucide-react";

const digitos = (s) => String(s || "").replace(/\D/g, "");
/** DDD + últimos 8 dígitos (igual ao funil): casa telefone com ou sem 55 e com ou sem o 9. */
export function chaveTelefone(tel) {
  let d = digitos(tel);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length < 10) return "";
  return d.slice(0, 2) + d.slice(-8);
}
const brl = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const data = (d) => {
  const t = Date.parse(String(d || "") + (/Z$/.test(String(d || "")) ? "" : "Z"));
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("pt-BR") : "";
};
const lista = (r) => (Array.isArray(r) ? r : r?.items || []);

export default function ClienteDaConversa({ conversa, ownerId, clientes = [], onVincular }) {
  const [cliente, setCliente] = useState(null);
  const [pedidos, setPedidos] = useState([]);
  const [carregando, setCarregando] = useState(false);
  const [vinculando, setVinculando] = useState(false);
  const [busca, setBusca] = useState("");

  const chave = chaveTelefone(conversa?.telefone);

  useEffect(() => {
    let vivo = true;
    async function carregar() {
      setCliente(null);
      setPedidos([]);
      if (!conversa?.id || !ownerId) return;
      setCarregando(true);
      try {
        // Cadastro: o vinculado; senão o de mesmo telefone na conta
        let cli = null;
        if (conversa.cliente_id) {
          cli = lista(await base44.entities.Cliente.filter({ id: conversa.cliente_id }, "-created_date", 1).catch(() => []))[0] || null;
        }
        const mesmos = chave ? clientes.filter((c) => chaveTelefone(c.telefone) === chave) : [];
        if (!cli && mesmos.length) cli = mesmos[0];
        // Orçamentos e vendas: do cadastro vinculado e de cadastros repetidos com o mesmo telefone
        const ids = [...new Set([cli?.id, ...mesmos.map((c) => c.id)].filter(Boolean))];
        const rows = ids.length
          ? lista(await base44.entities.Pedido.filter({ fornecedor_id: ownerId, cliente_id: { $in: ids } }, "-created_date", 30).catch(() => []))
          : [];
        if (vivo) { setCliente(cli); setPedidos(rows); }
      } finally {
        if (vivo) setCarregando(false);
      }
    }
    carregar();
    return () => { vivo = false; };
  }, [conversa?.id, conversa?.cliente_id, ownerId, chave, clientes]);

  const opcoes = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const dig = digitos(busca);
    if (termo.length < 2) return [];
    return clientes.filter((c) =>
      String(c.nome || "").toLowerCase().includes(termo)
      || (dig.length >= 4 && (digitos(c.telefone).includes(dig) || digitos(c.cpf_cnpj).includes(dig)))
    ).slice(0, 8);
  }, [busca, clientes]);

  if (!conversa) return null;
  const orcamentos = pedidos.filter((p) => p.tipo === "orcamento");
  const vendas = pedidos.filter((p) => p.tipo === "venda");
  const naoVinculado = cliente && !conversa.cliente_id;

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <UserRound className="h-3.5 w-3.5 text-slate-500" />
        {carregando && <span className="text-slate-400">Carregando cadastro…</span>}
        {!carregando && cliente && (
          <>
            <span className="font-semibold text-slate-800">{cliente.nome}</span>
            {cliente.cpf_cnpj && <span className="text-slate-500">{cliente.cpf_cnpj}</span>}
            {(cliente.cidade || cliente.estado) && <span className="text-slate-500">{[cliente.cidade, cliente.estado].filter(Boolean).join("/")}</span>}
            <a className="text-emerald-700 underline" href={createPageUrl("Clientes")}>Meus Clientes</a>
            {naoVinculado && (
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => onVincular?.(conversa, cliente.id)}>
                <Link2 className="mr-1 h-3 w-3" />Vincular este cadastro
              </Button>
            )}
          </>
        )}
        {!carregando && !cliente && (
          <>
            <span className="text-slate-500">Conversa sem cliente vinculado.</span>
            {!vinculando && (
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => setVinculando(true)}>
                <Link2 className="mr-1 h-3 w-3" />Vincular cliente
              </Button>
            )}
          </>
        )}
      </div>

      {vinculando && !cliente && (
        <div className="mt-2 space-y-1">
          <div className="flex items-center gap-2">
            <Input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome, telefone ou CPF/CNPJ do cliente" className="h-8 text-xs" />
            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => { setVinculando(false); setBusca(""); }}><X className="h-4 w-4" /></Button>
          </div>
          {opcoes.map((c) => (
            <button key={c.id} type="button" className="block w-full rounded px-2 py-1 text-left hover:bg-white"
              onClick={() => { onVincular?.(conversa, c.id); setVinculando(false); setBusca(""); }}>
              <span className="font-medium text-slate-800">{c.nome}</span>
              <span className="ml-2 text-slate-500">{c.telefone || ""} {c.cpf_cnpj || ""}</span>
            </button>
          ))}
          {busca.trim().length >= 2 && !opcoes.length && <p className="px-2 text-slate-400">Nenhum cliente encontrado.</p>}
        </div>
      )}

      {cliente && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {!pedidos.length && !carregando && <span className="text-slate-400">Nenhum orçamento ou venda para este cliente.</span>}
          {orcamentos.map((p) => (
            <a key={p.id} href={createPageUrl("Orcamentos") + "?abrir=" + p.id} title="Abrir o orçamento">
              <Badge variant="outline" className="cursor-pointer gap-1 border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100">
                <FileText className="h-3 w-3" />Orçamento {data(p.created_date)} · {brl(p.total)}
              </Badge>
            </a>
          ))}
          {vendas.map((p) => (
            <a key={p.id} href={createPageUrl("Vendas")} title="Ver em Vendas">
              <Badge variant="outline" className="cursor-pointer gap-1 border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100">
                <ShoppingCart className="h-3 w-3" />Venda {data(p.created_date)} · {brl(p.total)}
              </Badge>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
