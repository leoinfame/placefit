import React, { useState, useEffect } from "react";

// Item 034 — visual aprovado da ficha completa. Só texto puro (sem HTML) e seções vazias são omitidas.
// As colunas seguem a largura do próprio bloco, então serve igual em celular, computador e modal.
function Foto({ src, alt, legenda }) {
  const [falhou, setFalhou] = useState(false);
  return (
    <figure className="min-w-0">
      <div className="aspect-square rounded-2xl border border-[#e2e4dd] bg-white flex items-center justify-center overflow-hidden">
        {src && !falhou
          ? <img src={src} alt={alt || legenda || ""} onError={() => setFalhou(true)} className="max-w-full max-h-full object-contain" />
          : <span className="px-3 text-center text-sm text-[#4d5148]">{alt || legenda || "Foto indisponível"}</span>}
      </div>
      {legenda && <figcaption className="mt-2 text-sm text-[#4d5148] break-words">{legenda}</figcaption>}
    </figure>
  );
}

function Video({ video, urls }) {
  const [falhou, setFalhou] = useState(false);
  const [emPe, setEmPe] = useState(false);
  const src = urls[video.uri];
  const capa = urls[video.capa_uri];

  // O vídeo só carrega no play, então a capa indica antes se ele foi gravado em pé.
  useEffect(() => {
    if (!capa) return;
    const img = new Image();
    img.onload = () => setEmPe(img.naturalHeight > img.naturalWidth);
    img.src = capa;
    return () => { img.onload = null; };
  }, [capa]);

  const celular = video.uri_celular && urls[video.uri_celular];
  return (
    <section>
      {video.titulo && <h3 className="text-xl font-bold mb-3">Vídeo: {video.titulo}</h3>}
      {src && !falhou ? (
        <video
          key={src}
          controls
          playsInline
          preload="none"
          poster={capa || undefined}
          onLoadedMetadata={(e) => setEmPe(e.currentTarget.videoHeight > e.currentTarget.videoWidth)}
          aria-label={video.titulo || "Vídeo do produto"}
          className={`w-full rounded-2xl bg-[#171a15] object-contain ${emPe ? "aspect-[9/16] max-w-[360px] mx-auto" : "aspect-video max-h-[70vh]"}`}
        >
          {celular && <source src={celular} type="video/mp4" media="(max-width: 640px)" />}
          <source src={src} type="video/mp4" onError={() => setFalhou(true)} />
        </video>
      ) : (
        <p className="rounded-2xl bg-[#f3f4f1] p-4 text-sm text-[#4d5148]">Vídeo indisponível no momento.</p>
      )}
      {video.legenda && <p className="mt-2 text-sm text-[#4d5148] whitespace-pre-line">{video.legenda}</p>}
    </section>
  );
}

export default function FichaCompletaView({ produto, conteudo, urls = {} }) {
  const c = conteudo || {};
  const fotos = c.fotos?.length ? c.fotos : produto?.foto ? [{ capa: produto.foto, alt: produto.nome }] : [];
  const blocos = (c.blocos || []).filter((b) => b.titulo || b.texto);
  const specs = (c.especificacoes || []).filter((s) => s.nome || s.valor);
  const videos = (c.videos || []).filter((v) => v.uri);
  const temMedidas = specs.length > 0 || c.nota_especificacoes;

  return (
    <article className="bg-[#f3f4f1] text-[#171a15] p-5 rounded-2xl">
      <p className="text-xs font-bold uppercase tracking-widest text-[#445214] break-words">
        {[produto?.categoria, produto?.cod].filter(Boolean).join(" · ")}
      </p>
      <h2 className="mt-2 text-4xl font-extrabold tracking-tight break-words">{c.titulo || produto?.nome}</h2>

      {fotos.length > 0 && (
        <div className="mt-5 grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(max(100px, 30%), 1fr))" }}>
          {fotos.map((f, i) => (
            <Foto key={(f.uri || f.capa) + i + (urls[f.uri] || "")} src={f.capa || urls[f.uri]} alt={f.alt} legenda={f.legenda} />
          ))}
        </div>
      )}

      {(blocos.length > 0 || temMedidas || videos.length > 0) && (
        <div className="mt-6 rounded-2xl border border-[#e2e4dd] bg-white p-5 space-y-7">
          {blocos.map((b, i) => (
            <section key={i}>
              {b.titulo && <h3 className="text-xl font-bold mb-2">{b.titulo}</h3>}
              {b.texto && <p className="leading-relaxed whitespace-pre-line break-words">{b.texto}</p>}
            </section>
          ))}

          {temMedidas && (
            <section>
              <h3 className="text-xl font-bold mb-3">{c.titulo_especificacoes || "Medidas e especificações"}</h3>
              {specs.length > 0 && (
                <dl className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))" }}>
                  {specs.map((s, i) => (
                    <div key={i} className="flex flex-col rounded-xl bg-[#eff3e0] p-4">
                      <dt className="order-2 text-sm text-[#4d5148]">{s.nome}</dt>
                      <dd className="order-1 text-xl font-bold break-words">{[s.valor, s.unidade].filter(Boolean).join(" ")}</dd>
                      {s.fonte && (
                        <dd className="order-3 mt-1 text-sm text-[#4d5148]">
                          Fonte:{" "}
                          {/^https:\/\//.test(s.fonte_url || "")
                            ? <a href={s.fonte_url} target="_blank" rel="noopener noreferrer" className="underline text-[#33400c]">{s.fonte}</a>
                            : s.fonte}
                        </dd>
                      )}
                    </div>
                  ))}
                </dl>
              )}
              {c.nota_especificacoes && <p className="mt-3 text-sm text-[#4d5148] whitespace-pre-line">{c.nota_especificacoes}</p>}
            </section>
          )}

          {videos.map((v, i) => <Video key={v.uri + i} video={v} urls={urls} />)}
        </div>
      )}
    </article>
  );
}
