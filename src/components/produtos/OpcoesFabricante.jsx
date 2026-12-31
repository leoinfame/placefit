import React, { useState } from "react";
import { Factory, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { estaAtivo, precoVenda } from "@/components/produtos/fabricantePreco";

const formatBRL = (v) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Preços de cada fabricante para o mesmo produto, com o botão de trocar qual está em uso. */
export function OpcoesFabricante({ variation, onEscolher }) {
  return (
    <div className="rounded-lg border border-blue-200 p-2 space-y-1.5">
      <p className="text-xs font-medium text-gray-700">{variation.tmpl.nome}</p>
      {variation.ativos > 1 && (
        <p className="text-xs text-amber-700">Está repetido na loja. Escolha um fabricante.</p>
      )}
      {!variation.emUso && (
        <p className="text-xs text-gray-500">Oculto da loja. Escolha um fabricante para publicar.</p>
      )}
      {variation.opcoes.map((sp) => {
        const unico = estaAtivo(sp) && variation.ativos === 1;
        return (
          <div key={sp.id} className={`flex items-center gap-2 rounded-lg border p-2 text-xs ${unico ? "border-green-300 bg-green-50" : "bg-gray-50"}`}>
            <div className="min-w-0 flex-1">
              <p className="font-medium text-gray-800">{sp.fabricante_nome || "Sem fabricante"}</p>
              <p className="text-gray-500">
                {formatBRL(sp.preco)} + {Number(sp.margem) || 0}% = <span className="font-semibold text-green-600">{formatBRL(precoVenda(sp))}</span>
                {Number(sp.sale_price) > 0 && " (promocional)"}
              </p>
            </div>
            {unico
              ? <Badge className="bg-green-100 text-green-700 text-xs flex-shrink-0">Em uso</Badge>
              : (
                <Button size="sm" variant="outline" className="h-7 text-xs flex-shrink-0" onClick={() => onEscolher(variation, sp)}>
                  Usar este
                </Button>
              )}
          </div>
        );
      })}
    </div>
  );
}

/** Confirma a troca mostrando o preço de venda antes e depois, com a margem editável. */
export function EscolherFabricanteDialog({ variation, sp, saving, onConfirm, onClose }) {
  const [margem, setMargem] = useState(String(Number(sp.margem) || 0));
  const promocional = Number(sp.sale_price) > 0;
  return (
    <Dialog open onOpenChange={(aberto) => { if (!aberto && !saving) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Factory className="w-5 h-5 text-blue-600" /> Usar {sp.fabricante_nome || "este preço"}
          </DialogTitle>
          <DialogDescription>{variation.tmpl.nome}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 pt-2">
          <div className="rounded-lg bg-gray-50 p-3 text-sm space-y-1">
            {variation.emUso && (
              <div className="flex justify-between gap-3">
                <span className="text-gray-500">Venda hoje ({variation.sp.fabricante_nome || "sem fabricante"})</span>
                <span className="text-gray-700">{formatBRL(precoVenda(variation.sp))}</span>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <span className="text-gray-500">Preço do fabricante</span>
              <span className="text-gray-700">{formatBRL(sp.preco)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-gray-500">Venda com a troca</span>
              <span className="font-bold text-green-600">{formatBRL(precoVenda(sp, margem))}</span>
            </div>
          </div>
          <div>
            <Label htmlFor="margem-fabricante">Margem (%)</Label>
            <Input id="margem-fabricante" type="number" value={margem} onChange={(e) => setMargem(e.target.value)} className="mt-1" />
            {promocional && <p className="text-xs text-amber-700 mt-1">Este item tem preço promocional, que vale no lugar da margem.</p>}
          </div>
          <p className="text-xs text-gray-500">
            {variation.emUso ? "A loja passa a mostrar só este preço." : "O produto volta para a loja com este preço."} Os outros ficam guardados aqui.
          </p>
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button onClick={() => onConfirm(Number(margem) || 0)} disabled={saving || !(precoVenda(sp, margem) > 0)}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {variation.emUso ? "Trocar" : "Usar e publicar"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
