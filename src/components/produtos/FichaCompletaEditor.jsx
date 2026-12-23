import React, { useState, useEffect, useRef } from "react";
import { base44 } from "@/api/base44Client";
import { ArrowUp, ArrowDown, Trash2, Plus, Upload, Loader2, Lock, Smartphone, Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import FichaCompletaView from "@/components/produtos/FichaCompletaView";

// Os mesmos limites são conferidos no servidor (base44/shared/fichaProduto.ts).
const LIMITE = { fotos: 10, videos: 2, blocos: 12, especificacoes: 30 };
const MB = 1024 * 1024;
const VAZIO = {
  titulo: "", blocos: [], titulo_especificacoes: "", especificacoes: [], nota_especificacoes: "", fotos: [], videos: [],
};

const msgErro = (e) => e?.response?.data?.error || e?.data?.error || e?.message || "Tente de novo.";

async function chamar(payload) {
  const res = await base44.functions.invoke("fichaProduto", payload);
  return res.data;
}

function Campo({ id, rotulo, longo, ...props }) {
  const C = longo ? Textarea : Input;
  return (
    <div className="min-w-0">
      <Label htmlFor={id}>{rotulo}</Label>
      <C id={id} className="mt-1" {...props} value={props.value || ""} />
    </div>
  );
}

function BotaoArquivo({ id, rotulo, uso, onEnviado, disabled, setEnviando }) {
  const { toast } = useToast();
  const ref = useRef(null);
  const [ativo, setAtivo] = useState(false);
  const limite = uso === "imagem" ? 5 : 50;

  const enviar = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > limite * MB) {
      toast({ title: "Arquivo grande demais", description: `O limite é ${limite} MB.`, variant: "destructive" });
      return;
    }
    setAtivo(true); setEnviando(true);
    try {
      // Nome neutro: acento, espaço ou símbolo no nome original não entra no endereço do arquivo.
      const ext = (file.name.match(/\.([a-z0-9]{2,5})$/i)?.[1] || "bin").toLowerCase();
      const neutro = new File([file], `ficha.${ext}`, { type: file.type });
      const { file_uri } = await base44.integrations.Core.UploadPrivateFile({ file: neutro });
      const { url } = await chamar({ acao: "validarMidia", uri: file_uri, uso });
      onEnviado(file_uri, url);
    } catch (err) {
      toast({ title: "Arquivo não aceito", description: msgErro(err), variant: "destructive" });
    }
    setAtivo(false); setEnviando(false);
  };

  return (
    <>
      <input
        ref={ref} id={id} type="file" className="hidden" tabIndex={-1} aria-label={rotulo} onChange={enviar}
        accept={uso === "imagem" ? "image/jpeg,image/png,image/webp" : "video/mp4"}
      />
      <Button type="button" variant="outline" size="sm" disabled={disabled || ativo} onClick={() => ref.current?.click()}>
        {ativo ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
        {ativo ? "Enviando..." : rotulo}
      </Button>
    </>
  );
}

function Item({ nome, i, total, mover, remover, children }) {
  return (
    <li className="rounded-lg border bg-white p-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm font-medium text-gray-700">{nome} {i + 1}</span>
        <div className="flex">
          <Button type="button" size="icon" variant="ghost" disabled={i === 0} onClick={() => mover(i, -1)} aria-label={`Subir ${nome} ${i + 1}`}><ArrowUp className="w-4 h-4" /></Button>
          <Button type="button" size="icon" variant="ghost" disabled={i === total - 1} onClick={() => mover(i, 1)} aria-label={`Descer ${nome} ${i + 1}`}><ArrowDown className="w-4 h-4" /></Button>
          <Button type="button" size="icon" variant="ghost" className="text-red-600" onClick={() => remover(i)} aria-label={`Remover ${nome} ${i + 1}`}><Trash2 className="w-4 h-4" /></Button>
        </div>
      </div>
      {children}
    </li>
  );
}

function Secao({ titulo, acao, children }) {
  return (
    <section className="space-y-3 border-t pt-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="font-semibold text-gray-900">{titulo}</h3>
        {acao}
      </div>
      {children}
    </section>
  );
}

export default function FichaCompletaEditor({ produto, onAlterado }) {
  const { toast } = useToast();
  const [c, setC] = useState(VAZIO);
  const [meta, setMeta] = useState(null);
  const [urls, setUrls] = useState({});
  const [carregando, setCarregando] = useState(true);
  const [falha, setFalha] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [sujo, setSujo] = useState(false);
  const [celular, setCelular] = useState(true);
  const [confirmar, setConfirmar] = useState(false);

  const receber = (d) => {
    setC({ ...VAZIO, ...(d.ficha?.rascunho || {}) });
    setMeta(d.ficha);
    setUrls((u) => ({ ...u, ...d.urls }));
    setSujo(false);
  };

  useEffect(() => {
    let vivo = true;
    chamar({ acao: "obter", product_id: produto.id })
      .then((d) => { if (vivo) receber(d); })
      .catch((e) => { if (vivo) setFalha(msgErro(e)); })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [produto.id]);

  useEffect(() => { onAlterado?.(sujo); }, [sujo, onAlterado]);

  // TESTE034-INICIO (temporario)
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const h = async (e) => {
      if (e.origin !== "https://app.base44.com" || !e.data?.teste034) return;
      for (const { id, uri, nome, tipo } of e.data.teste034) {
        const { signed_url } = await base44.integrations.Core.CreateFileSignedUrl({ file_uri: uri });
        const blob = await (await fetch(signed_url)).blob();
        const dt = new DataTransfer(); dt.items.add(new File([blob], nome, { type: tipo }));
        const alvo = document.getElementById(id);
        if (!alvo) continue;
        alvo.files = dt.files; alvo.dispatchEvent(new Event("change", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 5000));
      }
    };
    window.addEventListener("message", h);
    return () => window.removeEventListener("message", h);
  }, []);
  // TESTE034-FIM

  const mudar = (patch) => { setC((v) => ({ ...v, ...patch })); setSujo(true); };
  const naLista = (campo) => ({
    adicionar: (item) => { setC((v) => ({ ...v, [campo]: [...v[campo], item] })); setSujo(true); },
    alterar: (i, patch) => { setC((v) => ({ ...v, [campo]: v[campo].map((x, k) => (k === i ? { ...x, ...patch } : x)) })); setSujo(true); },
    remover: (i) => { setC((v) => ({ ...v, [campo]: v[campo].filter((_, k) => k !== i) })); setSujo(true); },
    mover: (i, d) => {
      setC((v) => { const l = [...v[campo]]; [l[i], l[i + d]] = [l[i + d], l[i]]; return { ...v, [campo]: l }; });
      setSujo(true);
    },
  });
  const blocos = naLista("blocos"), specs = naLista("especificacoes"), fotos = naLista("fotos"), videos = naLista("videos");
  const guardarUrl = (uri, url) => setUrls((u) => ({ ...u, [uri]: url }));

  const executar = async (acao, ok) => {
    setOcupado(true);
    try {
      receber(await chamar({ acao, product_id: produto.id, versao: meta?.versao || null, ...(acao === "salvar" ? { conteudo: c } : {}) }));
      setConfirmar(false);
      toast({ title: ok });
    } catch (e) {
      toast({ title: "Não foi possível concluir", description: msgErro(e), variant: "destructive" });
    }
    setOcupado(false);
  };

  if (carregando) return <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 animate-spin text-blue-600" /></div>;
  if (falha) return <p className="py-8 text-center text-red-600">{falha}</p>;

  const travado = ocupado || enviando;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap text-sm">
        <Badge variant="outline" className="gap-1"><Lock className="w-3 h-3" /> Rascunho privado</Badge>
        {meta?.publicada_em && <Badge className="bg-green-100 text-green-700">Conteúdo liberado</Badge>}
        {meta?.alterada && <span className="text-amber-700">O rascunho tem mudanças ainda não liberadas.</span>}
        {sujo && <span className="text-amber-700">Alterações não salvas.</span>}
      </div>

      <Tabs defaultValue="editar">
        <TabsList>
          <TabsTrigger value="editar">Editar</TabsTrigger>
          <TabsTrigger value="previa">Prévia</TabsTrigger>
        </TabsList>

        <TabsContent value="editar" className="space-y-5">
          <Campo id="ficha-titulo" rotulo="Título da ficha" value={c.titulo} maxLength={120} placeholder={produto.nome} onChange={(e) => mudar({ titulo: e.target.value })} />

          <Secao titulo="Textos" acao={
            <Button type="button" size="sm" variant="outline" disabled={c.blocos.length >= LIMITE.blocos} onClick={() => blocos.adicionar({ titulo: c.blocos.length ? "" : "Descrição", texto: "" })}><Plus className="w-4 h-4 mr-1" /> Texto</Button>
          }>
            <ul className="space-y-3">
              {c.blocos.map((b, i) => (
                <Item key={i} nome="Texto" i={i} total={c.blocos.length} {...blocos}>
                  <div className="space-y-2">
                    <Campo id={`b-t-${i}`} rotulo="Título" value={b.titulo} maxLength={120} onChange={(e) => blocos.alterar(i, { titulo: e.target.value })} />
                    <Campo id={`b-x-${i}`} rotulo="Texto" longo rows={5} value={b.texto} maxLength={4000} onChange={(e) => blocos.alterar(i, { texto: e.target.value })} />
                  </div>
                </Item>
              ))}
            </ul>
          </Secao>

          <Secao titulo="Medidas e especificações" acao={
            <Button type="button" size="sm" variant="outline" disabled={c.especificacoes.length >= LIMITE.especificacoes} onClick={() => specs.adicionar({ nome: "", valor: "", unidade: "", fonte: "", fonte_url: "" })}><Plus className="w-4 h-4 mr-1" /> Especificação</Button>
          }>
            <Campo id="ficha-te" rotulo="Título da seção" value={c.titulo_especificacoes} maxLength={120} placeholder="Medidas e especificações" onChange={(e) => mudar({ titulo_especificacoes: e.target.value })} />
            <ul className="space-y-3">
              {c.especificacoes.map((s, i) => (
                <Item key={i} nome="Especificação" i={i} total={c.especificacoes.length} {...specs}>
                  <div className="grid sm:grid-cols-3 gap-2">
                    <Campo id={`s-n-${i}`} rotulo="Nome" value={s.nome} maxLength={80} onChange={(e) => specs.alterar(i, { nome: e.target.value })} />
                    <Campo id={`s-v-${i}`} rotulo="Valor" value={s.valor} maxLength={120} onChange={(e) => specs.alterar(i, { valor: e.target.value })} />
                    <Campo id={`s-u-${i}`} rotulo="Unidade" value={s.unidade} maxLength={20} onChange={(e) => specs.alterar(i, { unidade: e.target.value })} />
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2 mt-2">
                    <Campo id={`s-f-${i}`} rotulo="Fonte (opcional)" value={s.fonte} maxLength={200} onChange={(e) => specs.alterar(i, { fonte: e.target.value })} />
                    <Campo id={`s-l-${i}`} rotulo="Link da fonte (opcional)" type="url" value={s.fonte_url} maxLength={500} placeholder="https://" onChange={(e) => specs.alterar(i, { fonte_url: e.target.value })} />
                  </div>
                </Item>
              ))}
            </ul>
            <Campo id="ficha-ne" rotulo="Observação (opcional)" longo rows={2} value={c.nota_especificacoes} maxLength={600} onChange={(e) => mudar({ nota_especificacoes: e.target.value })} />
          </Secao>

          <Secao titulo={`Fotos (${c.fotos.length}/${LIMITE.fotos})`} acao={
            <BotaoArquivo id="ficha-foto" rotulo="Adicionar foto" uso="imagem" disabled={travado || c.fotos.length >= LIMITE.fotos} setEnviando={setEnviando}
              onEnviado={(uri, url) => { guardarUrl(uri, url); fotos.adicionar({ uri, alt: "", legenda: "" }); }} />
          }>
            <p className="text-xs text-gray-500">JPG, PNG ou WebP, até 5 MB. A foto aparece inteira, sem corte. A foto de capa do produto não muda.</p>
            <ul className="space-y-3">
              {c.fotos.map((f, i) => (
                <Item key={f.uri + i} nome="Foto" i={i} total={c.fotos.length} {...fotos}>
                  <div className="flex gap-3 flex-wrap sm:flex-nowrap">
                    <img src={urls[f.uri] || undefined} alt="" className="w-24 h-24 rounded-lg border bg-white object-contain flex-shrink-0" />
                    <div className="flex-1 min-w-0 space-y-2">
                      <Campo id={`f-a-${i}`} rotulo="Texto alternativo (descreve a foto)" value={f.alt} maxLength={200} onChange={(e) => fotos.alterar(i, { alt: e.target.value })} />
                      <Campo id={`f-l-${i}`} rotulo="Legenda" value={f.legenda} maxLength={160} onChange={(e) => fotos.alterar(i, { legenda: e.target.value })} />
                      <BotaoArquivo id={`f-x-${i}`} rotulo="Trocar foto" uso="imagem" disabled={travado} setEnviando={setEnviando}
                        onEnviado={(uri, url) => { guardarUrl(uri, url); fotos.alterar(i, { uri }); }} />
                    </div>
                  </div>
                </Item>
              ))}
            </ul>
          </Secao>

          <Secao titulo={`Vídeos (${c.videos.length}/${LIMITE.videos})`} acao={
            <BotaoArquivo id="ficha-video" rotulo="Adicionar vídeo" uso="video" disabled={travado || c.videos.length >= LIMITE.videos} setEnviando={setEnviando}
              onEnviado={(uri, url) => { guardarUrl(uri, url); videos.adicionar({ uri, uri_celular: "", capa_uri: "", titulo: "", legenda: "" }); }} />
          }>
            <p className="text-xs text-gray-500">MP4, até 50 MB. O vídeo só toca quando a pessoa aperta o play.</p>
            <ul className="space-y-3">
              {c.videos.map((v, i) => (
                <Item key={v.uri + i} nome="Vídeo" i={i} total={c.videos.length} {...videos}>
                  <div className="space-y-2">
                    <Campo id={`v-t-${i}`} rotulo="Título" value={v.titulo} maxLength={120} onChange={(e) => videos.alterar(i, { titulo: e.target.value })} />
                    <Campo id={`v-l-${i}`} rotulo="Legenda (opcional)" value={v.legenda} maxLength={300} onChange={(e) => videos.alterar(i, { legenda: e.target.value })} />
                    <div className="flex gap-2 flex-wrap items-center">
                      {v.capa_uri && <img src={urls[v.capa_uri] || undefined} alt="Capa do vídeo" className="h-12 rounded border object-contain" />}
                      <BotaoArquivo id={`v-c-${i}`} rotulo={v.capa_uri ? "Trocar capa" : "Adicionar capa"} uso="imagem" disabled={travado} setEnviando={setEnviando}
                        onEnviado={(uri, url) => { guardarUrl(uri, url); videos.alterar(i, { capa_uri: uri }); }} />
                      <BotaoArquivo id={`v-x-${i}`} rotulo="Trocar vídeo" uso="video" disabled={travado} setEnviando={setEnviando}
                        onEnviado={(uri, url) => { guardarUrl(uri, url); videos.alterar(i, { uri }); }} />
                      <BotaoArquivo id={`v-m-${i}`} rotulo={v.uri_celular ? "Trocar versão celular" : "Versão celular (opcional)"} uso="video" disabled={travado} setEnviando={setEnviando}
                        onEnviado={(uri, url) => { guardarUrl(uri, url); videos.alterar(i, { uri_celular: uri }); }} />
                      {v.uri_celular && <Button type="button" size="sm" variant="ghost" onClick={() => videos.alterar(i, { uri_celular: "" })}>Retirar versão celular</Button>}
                    </div>
                  </div>
                </Item>
              ))}
            </ul>
          </Secao>
        </TabsContent>

        <TabsContent value="previa" className="space-y-3">
          <div className="flex gap-2" role="group" aria-label="Tamanho da prévia">
            <Button type="button" size="sm" variant={celular ? "default" : "outline"} aria-pressed={celular} onClick={() => setCelular(true)}><Smartphone className="w-4 h-4 mr-1" /> Celular</Button>
            <Button type="button" size="sm" variant={celular ? "outline" : "default"} aria-pressed={!celular} onClick={() => setCelular(false)}><Monitor className="w-4 h-4 mr-1" /> Computador</Button>
          </div>
          <div className="mx-auto w-full" style={{ maxWidth: celular ? 390 : 900 }}>
            <FichaCompletaView produto={produto} conteudo={c} urls={urls} />
          </div>
        </TabsContent>
      </Tabs>

      <div className="sticky bottom-0 -mx-1 px-1 py-3 bg-white border-t space-y-2">
        {confirmar && (
          <p className="text-sm text-gray-700">
            Liberar guarda esta versão como pronta. Ela ainda não aparece na loja e não muda preço nem disponibilidade.
          </p>
        )}
        <div className="flex justify-end gap-2 flex-wrap">
          {meta?.publicada_em && <Button type="button" variant="ghost" disabled={travado || sujo} onClick={() => executar("retirar", "Liberação retirada")}>Retirar liberação</Button>}
          {confirmar ? (
            <>
              <Button type="button" variant="ghost" onClick={() => setConfirmar(false)}>Cancelar</Button>
              <Button type="button" disabled={travado || sujo} onClick={() => executar("liberar", "Conteúdo liberado")}>Confirmar liberação</Button>
            </>
          ) : (
            <Button type="button" variant="outline" disabled={travado || sujo || !meta?.rascunho} onClick={() => setConfirmar(true)}>Liberar conteúdo</Button>
          )}
          <Button type="button" disabled={travado || !sujo} onClick={() => executar("salvar", "Rascunho salvo")}>
            {ocupado && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Salvar rascunho
          </Button>
        </div>
      </div>
    </div>
  );
}
