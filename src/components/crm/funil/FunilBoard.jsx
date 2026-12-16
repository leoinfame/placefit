import React, { useMemo, useRef } from "react";
import { DragDropContext, Droppable, Draggable } from "@hello-pangea/dnd";
import { Badge } from "@/components/ui/badge";
import { ANTIGOS, DIAS_NOVO, STAGES, corDoTempo, ehAntigo, tempoDesde } from "@/components/crm/funil/etapasFunil";
import { visualDaEtapa } from "@/lib/crmEtapas";

// Funil comercial arrastável: cada coluna é uma etapa da CRMConversa.
// Soltar um card em outra coluna chama onMover(conversa, etapa) — quem grava
// é a tela do CRM, com reversão automática se o salvamento falhar.
// O card é uma div (não um botão): a biblioteca de arraste recusa iniciar o
// gesto quando o clique cai dentro de button/input/select (bloqueio silencioso).
export default function FunilBoard({ conversas = [], etapas = [], orcInfo = {}, agora, nomeContato, nomeTelefone, onAbrir, onMover }) {
  const ultimoArrasto = useRef(0);

  // Colunas = etapas configuradas na conta (CRM → Configuração). Antes de
  // carregarem, cai na lista padrão para o quadro nunca ficar vazio.
  const colunas = useMemo(() => {
    const base = etapas.length
      ? etapas.map((etapa) => ({ chave: etapa.chave, nome: etapa.nome, ...visualDaEtapa(etapa.cor) }))
      : STAGES.map((stage) => ({ chave: stage.value, nome: stage.label, color: stage.color, dot: stage.dot }));
    // Coluna só de exibição, no fim: novos contatos com mais de 15 dias sem andamento.
    return [...base, { chave: ANTIGOS, nome: "Antigos (+" + DIAS_NOVO + " dias)", dot: "bg-slate-300", virtual: true }];
  }, [etapas]);

  // Conversa numa etapa que não existe mais aparece na primeira coluna, em vez de sumir.
  const chaveDa = (conversa) => {
    if (ehAntigo(conversa, agora)) return ANTIGOS;
    return colunas.some((coluna) => !coluna.virtual && coluna.chave === conversa.etapa) ? conversa.etapa : colunas[0]?.chave;
  };
  const LIMITE_ANTIGOS = 40;

  function aoSoltar({ source, destination, draggableId }) {
    ultimoArrasto.current = Date.now();
    if (!destination) return;
    if (destination.droppableId === source.droppableId) return;
    if (destination.droppableId === ANTIGOS) return;
    const conversa = conversas.find((item) => item.id === draggableId);
    if (!conversa) return;
    onMover(conversa, destination.droppableId);
  }

  function abrir(conversation) {
    // Um arrasto não deve abrir a conversa ao soltar.
    if (Date.now() - ultimoArrasto.current < 250) return;
    onAbrir(conversation.id);
  }

  return (
    <DragDropContext onDragEnd={aoSoltar}>
      <div className="grid gap-3 overflow-x-auto pb-3 md:grid-cols-5">
        {colunas.map((stage) => {
          const todas = conversas.filter((conversation) => chaveDa(conversation) === stage.chave);
          const rows = stage.virtual ? todas.slice(0, LIMITE_ANTIGOS) : todas;
          return (
            <Droppable droppableId={stage.chave} key={stage.chave} isDropDisabled={Boolean(stage.virtual)}>
              {(dropProvided, dropSnapshot) => (
                <div
                  ref={dropProvided.innerRef}
                  {...dropProvided.droppableProps}
                  className={"min-h-[220px] rounded-2xl border bg-slate-50 p-3 transition-colors " + (dropSnapshot.isDraggingOver ? "border-emerald-400 bg-emerald-50" : "border-slate-200")}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className={"h-2.5 w-2.5 rounded-full " + stage.dot} />
                      <span className="text-sm font-semibold text-slate-800">{stage.nome}</span>
                    </div>
                    <Badge variant="secondary">{todas.length}</Badge>
                  </div>
                  {stage.virtual && (
                    <p className="mb-2 text-[11px] text-slate-500">Chegaram há mais de {DIAS_NOVO} dias e ninguém mexeu. Arraste para uma etapa para retomar.</p>
                  )}
                  <div className="space-y-2">
                    {rows.map((conversation, index) => (
                      <Draggable draggableId={conversation.id} index={index} key={conversation.id} disableInteractiveElementBlocking>
                        {(dragProvided, dragSnapshot) => (
                          <div
                            ref={dragProvided.innerRef}
                            {...dragProvided.draggableProps}
                            {...dragProvided.dragHandleProps}
                            style={dragProvided.draggableProps.style}
                            className={dragSnapshot.isDragging ? "opacity-95" : ""}
                          >
                            <div
                              onClick={() => abrir(conversation)}
                              className={"w-full cursor-grab select-none rounded-xl border bg-white p-3 text-left active:cursor-grabbing " + (dragSnapshot.isDragging ? "border-emerald-400 shadow-lg" : "border-slate-200 hover:border-emerald-300")}
                            >
                              <p className="text-sm font-semibold text-slate-900">{nomeContato(conversation)}</p>
                              <p className="mt-1 text-xs text-slate-500">{nomeTelefone(conversation)}</p>
                              <p className="mt-2 truncate text-xs text-slate-400">{conversation.ultima_mensagem || "Sem mensagens"}</p>
                              {orcInfo[conversation.id]?.qtd > 0 && (
                                <p className="mt-2 inline-flex rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800" title="Clique para ver e abrir os orçamentos">
                                  {orcInfo[conversation.id].qtd === 1 ? "1 orçamento" : orcInfo[conversation.id].qtd + " orçamentos"}
                                </p>
                              )}
                              {orcInfo[conversation.id]?.criado && (
                                <div className="mt-2 space-y-1">
                                  <div
                                    className={"inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium " + corDoTempo(orcInfo[conversation.id].criado, agora)}
                                    title={"Orçamento " + orcInfo[conversation.id].numero}
                                  >
                                    Orçamento há {tempoDesde(orcInfo[conversation.id].criado, agora)}
                                  </div>
                                  <p className={"text-[11px] " + (orcInfo[conversation.id].retorno ? "text-emerald-700" : "text-slate-500")}>
                                    {orcInfo[conversation.id].retorno
                                      ? "Cliente respondeu há " + tempoDesde(orcInfo[conversation.id].retorno, agora)
                                      : "Sem retorno do cliente desde o orçamento"}
                                  </p>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </Draggable>
                    ))}
                    {dropProvided.placeholder}
                    {todas.length > rows.length && (
                      <p className="pt-1 text-center text-[11px] text-slate-500">e mais {todas.length - rows.length} — veja todos em Conversas → Antigos</p>
                    )}
                  </div>
                </div>
              )}
            </Droppable>
          );
        })}
      </div>
    </DragDropContext>
  );
}