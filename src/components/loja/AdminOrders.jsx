import React, { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { confirmarPagamentoLoja } from "@/functions/confirmarPagamentoLoja";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Loader2, ShoppingCart, CheckCircle2, XCircle } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/components/ui/use-toast";

const STATUS = ["pendente", "confirmado", "pago", "enviado", "entregue", "cancelado"];

export default function AdminOrders({ stores }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [filterStore, setFilterStore] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const all = await base44.entities.LojaPedido.list("-created_date", 200);
      setOrders(all);
    } catch (e) { console.error(e); }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const confirmarPagamento = async (o) => {
    setConfirming(o.id);
    try {
      const res = await confirmarPagamentoLoja({ loja_pedido_id: o.id });
      const n = res?.data?.total_pedidos_compra ?? 0;
      toast({ title: "Pagamento confirmado!", description: `Pedido virou venda${n > 0 ? ` e ${n} pedido(s) de compra gerado(s)` : ""}.` });
      await load();
    } catch (e) {
      toast({ title: "Erro ao confirmar pagamento", description: e?.response?.data?.error || e?.message || "Tente novamente", variant: "destructive" });
    }
    setConfirming(null);
  };

  // Cancela um pedido pendente: so muda o status para "cancelado" e registra a data/hora.
  // Nao confirma pagamento, nao gera venda/lancamento financeiro e nao apaga o registro.
  // A permissao de atualizar o LojaPedido ja e restrita ao dono da loja (revendedor_id) ou admin (RLS da entidade).
  const cancelarPedido = async () => {
    const o = cancelTarget;
    if (!o || cancelling) return;
    if (o.status !== "pendente" || o.pagamento_status === "pago") { setCancelTarget(null); return; }
    setCancelling(true);
    try {
      await base44.entities.LojaPedido.update(o.id, { status: "cancelado", cancelado_em: new Date().toISOString() });
      toast({ title: "Pedido cancelado", description: `${o.numero_pedido || "Pedido"} saiu da fila de pendentes e ficou registrado como cancelado.` });
      setCancelTarget(null);
      await load();
    } catch (e) {
      toast({ title: "Erro ao cancelar pedido", description: e?.response?.data?.error || e?.message || "Tente novamente", variant: "destructive" });
    }
    setCancelling(false);
  };

  const storeName = (rid) => stores.find((s) => s.revendedor_id === rid)?.nome_loja || "—";
  const filtered = orders.filter((o) => (filterStore === "all" || o.revendedor_id === filterStore) && (filterStatus === "all" || o.status === filterStatus));
  const fmt = (v) => Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 });

  if (loading) return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <Select value={filterStore} onValueChange={setFilterStore}>
          <SelectTrigger className="w-48"><SelectValue placeholder="Todas as lojas" /></SelectTrigger>
          <SelectContent><SelectItem value="all">Todas as lojas</SelectItem>{stores.map((s) => <SelectItem key={s.id} value={s.revendedor_id}>{s.nome_loja}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent><SelectItem value="all">Todos status</SelectItem>{STATUS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {filtered.length === 0 ? (
        <div className="text-center py-16 text-gray-400"><ShoppingCart className="w-10 h-10 mx-auto mb-2 opacity-50" /><p>Nenhum pedido.</p></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="text-left p-2">Pedido</th><th className="text-left p-2">Loja</th><th className="text-left p-2">Cliente</th>
                <th className="text-left p-2">Itens</th><th className="text-right p-2">Total</th><th className="text-left p-2">Pagamento</th><th className="text-left p-2">Status</th><th className="text-left p-2">Data</th><th className="text-left p-2">Ação</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((o) => (
                <tr key={o.id} className="border-b hover:bg-gray-50">
                  <td className="p-2 font-mono text-xs">{o.numero_pedido}</td>
                  <td className="p-2">{storeName(o.revendedor_id)}</td>
                  <td className="p-2"><p className="font-medium">{o.cliente_nome}</p><p className="text-xs text-gray-400">{o.cliente_email}</p></td>
                  <td className="p-2">{(o.itens || []).length}</td>
                  <td className="p-2 text-right font-semibold">R$ {fmt(o.total)}</td>
                  <td className="p-2"><Badge variant="outline">{o.pagamento_metodo}</Badge></td>
                  <td className="p-2"><Badge variant="secondary">{o.status}</Badge>{o.status === "cancelado" && o.cancelado_em && (<p className="text-xs text-gray-400 mt-1">{new Date(o.cancelado_em).toLocaleString("pt-BR")}</p>)}</td>
                  <td className="p-2 text-xs text-gray-400">{o.created_date?.slice(0, 10)}</td>
                  <td className="p-2">
                    {o.pagamento_status === "pago" ? (
                      <Badge className="bg-green-100 text-green-700"><CheckCircle2 className="w-3 h-3 mr-1" />Pago</Badge>
                    ) : o.status === "cancelado" ? (
                      <Badge className="bg-red-100 text-red-700"><XCircle className="w-3 h-3 mr-1" />Cancelado</Badge>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" disabled={confirming === o.id} onClick={() => confirmarPagamento(o)} className="h-7 text-xs">
                          {confirming === o.id ? <Loader2 className="w-3 h-3 animate-spin" /> : "Confirmar Pagamento"}
                        </Button>
                        {o.status === "pendente" && (
                          <Button size="sm" variant="outline" disabled={confirming === o.id} onClick={() => setCancelTarget(o)} className="h-7 text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700">
                            Cancelar pedido
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AlertDialog open={!!cancelTarget} onOpenChange={(open) => { if (!open && !cancelling) setCancelTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar este pedido?</AlertDialogTitle>
            <AlertDialogDescription>
              Ele sai da fila de pendentes e fica registrado como cancelado.
              {cancelTarget && <> Pedido {cancelTarget.numero_pedido || ""} de {cancelTarget.cliente_nome || "cliente"}, total de R$ {fmt(cancelTarget.total)}. Isso não confirma pagamento, não gera venda e não apaga o registro.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelling}>Não, voltar</AlertDialogCancel>
            <AlertDialogAction disabled={cancelling} onClick={(e) => { e.preventDefault(); cancelarPedido(); }} className="bg-red-600 hover:bg-red-700">
              {cancelling ? <Loader2 className="w-4 h-4 animate-spin" /> : "Confirmar cancelamento"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}