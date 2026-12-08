import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import { Loader2 } from "lucide-react";

// Treinar o Léo V1: "Corrigir" numa resposta do bot (só Administrador).
// Grava uma LeoCorrecao pendente e pede à IA uma proposta de regra. Nada vira regra sem aprovação
// na tela Treinar o Léo > Correções, e nada é enviado ao cliente.
export default function CorrigirLeo({ mensagem, mensagens, conversaId, onClose }) {
  const { toast } = useToast();
  const [certa, setCerta] = useState("");
  const [escopo, setEscopo] = useState("vendedor");
  const [salvando, setSalvando] = useState(false);

  const salvar = async () => {
    setSalvando(true);
    try {
      const me = await base44.auth.me();
      const i = mensagens.findIndex((m) => m.id === mensagem.id);
      const contexto = mensagens.slice(Math.max(0, i - 8), i)
        .map((m) => (m.direcao === "recebida" ? "Pessoa: " : m.origem === "respondedor_ia" ? "Léo: " : "Dono (manual): ") + String(m.conteudo || ""))
        .join("\n").slice(-4000);
      const c = await base44.entities.LeoCorrecao.create({
        conversa_id: conversaId, mensagem_id: mensagem.id, resposta_original: String(mensagem.conteudo || ""),
        resposta_certa: certa.trim(), escopo, contexto, status: "pendente", criada_por: me?.email || ""
      });
      // A proposta pode levar alguns segundos: não segura a tela
      base44.functions.invoke("treinarLeo", { acao: "proporRegra", correcao_id: c.id }).catch(() => {});
      toast({ title: "Correção salva", description: "A proposta de regra aparece em Treinar o Léo › Correções para você aprovar." });
      onClose();
    } catch (e) {
      toast({ title: "Não salvou", description: e.message, variant: "destructive" });
    }
    setSalvando(false);
  };

  return (
    <Dialog open={Boolean(mensagem)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Corrigir resposta do Léo</DialogTitle>
          <DialogDescription>Não envia nada ao cliente. Vira uma proposta de regra que você aprova (ou não) em Treinar o Léo.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="rounded-lg bg-red-50 p-3"><p className="mb-1 text-xs font-semibold text-red-700">O Léo respondeu</p><p className="whitespace-pre-wrap text-sm">{mensagem?.conteudo}</p></div>
          <div>
            <Label>Como deveria ser</Label>
            <Textarea rows={5} value={certa} onChange={(e) => setCerta(e.target.value)} placeholder="Escreva a resposta certa ou explique o que ele deveria ter feito. Dá pra ditar com o teclado do celular ou Win+H." />
          </div>
          <div>
            <Label>Escopo</Label>
            <Select value={escopo} onValueChange={setEscopo}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="vendedor">Vendedor (Léo com cliente)</SelectItem>
                <SelectItem value="gerente">Gerente (Léo com o dono)</SelectItem>
                <SelectItem value="orcamento">Orçamento (modo gerente)</SelectItem>
                <SelectItem value="geral">Geral (cliente e dono)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>Cancelar</Button>
            <Button onClick={salvar} disabled={salvando || !certa.trim()}>{salvando && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Salvar correção</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
