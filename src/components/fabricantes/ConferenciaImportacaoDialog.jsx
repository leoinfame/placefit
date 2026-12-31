import React, { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const preco = (v) => (v > 0 ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—");

/** Conferencia antes de gravar: o que ja existe, o que e parecido (a pessoa decide) e o que e novo. */
export default function ConferenciaImportacaoDialog({ fabricante, plano, salvando, onConfirmar, onCancelar }) {
  const [decisoes, setDecisoes] = useState(() =>
    Object.fromEntries(plano.filter((p) => p.escolha).map((p) => [p.linha, p.escolha]))
  );
  const grupos = useMemo(() => ({
    duvida: plano.filter((p) => p.tipo === "duvida"),
    igual: plano.filter((p) => p.tipo === "igual"),
    novo: plano.filter((p) => p.tipo === "novo"),
    atualizar: plano.filter((p) => p.tipo === "atualizar"),
    erro: plano.filter((p) => p.tipo === "erro"),
  }), [plano]);

  const faltam = grupos.duvida.filter((p) => !decisoes[p.linha]).length;
  const decidir = (linha, valor) => setDecisoes((d) => ({ ...d, [linha]: valor }));
  const decidirRestantes = (valor) => setDecisoes((d) => {
    const n = { ...d };
    grupos.duvida.forEach((p) => { if (!n[p.linha]) n[p.linha] = valor; });
    return n;
  });

  const linha = (p) => (
    <div key={p.linha} className="grid gap-2 border-b py-2 text-sm md:grid-cols-2">
      <div>
        <div className="font-medium">{p.item.nome}</div>
        <div className="text-xs text-gray-500">{p.item.cod} · {preco(p.item.preco)}{p.motivo ? ` · ${p.motivo}` : ""}</div>
      </div>
      <select
        aria-label={`O que fazer com ${p.item.nome}`}
        className="h-9 w-full rounded-md border bg-white px-2 text-sm"
        value={decisoes[p.linha] || ""}
        disabled={salvando}
        onChange={(e) => decidir(p.linha, e.target.value)}
      >
        <option value="" disabled>Escolha…</option>
        {p.candidatos.map((t) => (
          <option key={t.id} value={t.id}>É o mesmo que: {t.nome} ({t.cod})</option>
        ))}
        <option value="novo">É outro produto: criar novo</option>
        <option value="pular">Não importar</option>
      </select>
    </div>
  );

  const secao = (titulo, lista, aberta) => lista.length > 0 && (
    <details open={aberta} className="rounded-md border p-3">
      <summary className="cursor-pointer font-semibold">{titulo} ({lista.length})</summary>
      <div className="mt-2">{lista.map(linha)}</div>
    </details>
  );

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !salvando) onCancelar(); }}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Conferir tabela de {fabricante.nome_fantasia || fabricante.razao_social}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-gray-600">Nada foi gravado ainda. {grupos.atualizar.length} produto(s) já importado(s) só terão o preço atualizado.</p>

        {grupos.duvida.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>{faltam > 0 ? `Faltam ${faltam} decisão(ões).` : "Tudo decidido."}</span>
            <Button size="sm" variant="outline" disabled={!faltam || salvando} onClick={() => decidirRestantes("pular")}>Não importar as que faltam</Button>
            <Button size="sm" variant="outline" disabled={!faltam || salvando} onClick={() => decidirRestantes("novo")}>Criar as que faltam</Button>
          </div>
        )}

        {secao("Parecidos: você decide", grupos.duvida, true)}
        {secao("Já existem: entram só como preço deste fabricante", grupos.igual, false)}
        {secao("Produtos novos", grupos.novo, false)}
        {grupos.erro.length > 0 && (
          <details className="rounded-md border border-red-200 p-3 text-sm">
            <summary className="cursor-pointer font-semibold text-red-700">Linhas com erro, não serão importadas ({grupos.erro.length})</summary>
            {grupos.erro.map((p) => <div key={p.linha} className="py-1">{p.motivo}</div>)}
          </details>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={salvando} onClick={onCancelar}>Cancelar</Button>
          <Button disabled={faltam > 0 || salvando} onClick={() => onConfirmar(decisoes)}>{salvando ? "Importando..." : "Importar"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
