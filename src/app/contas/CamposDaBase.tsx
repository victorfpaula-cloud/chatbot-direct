import { GRUPOS_DA_BASE, type FichaDaBase } from "@/lib/baseDoBot";
import { CLASSE_CAMPO_TEXTAREA, CLASSE_SECAO, CLASSE_TITULO_SECAO } from "./[id]/estilosDeCampo";

const linhasDoTexto = (texto: string) => texto.split("\n").reduce((n, l) => n + 1 + Math.floor(l.length / 60), 0);

/** Os campos da base, iguais na conta, no cadastro de cliente novo e na página que o dono preenche. */
export function CamposDaBase({ ficha, paraODono = false }: { ficha: FichaDaBase; paraODono?: boolean }) {
  return (
    <>
      {GRUPOS_DA_BASE.map((grupo) => (
        <section key={grupo.titulo} className={CLASSE_SECAO}>
          <h3 className={CLASSE_TITULO_SECAO}>{grupo.titulo}</h3>
          <div className="mt-4 grid gap-5 lg:grid-cols-2">
            {grupo.campos.map((campo) => {
              const texto = ficha[campo.chave] ?? "";
              const falta = !texto && campo.essencial && !paraODono;
              return (
                <div key={campo.chave} id={`campo-${campo.chave}`} className={`scroll-mt-6 ${campo.linhas >= 8 ? "lg:col-span-2" : ""}`}>
                  <label htmlFor={`ficha_${campo.chave}`} className="flex min-h-6 items-center gap-2 text-sm font-medium text-neutral-200">
                    {campo.titulo}
                    {falta && <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">falta preencher</span>}
                  </label>
                  <p className="mt-0.5 text-[13px] leading-snug text-neutral-400">
                    {paraODono && campo.chave === "duvidas" ? "O que os clientes sempre perguntam, com a resposta." : campo.dica}
                  </p>
                  <textarea
                    id={`ficha_${campo.chave}`}
                    name={`ficha_${campo.chave}`}
                    rows={Math.min(18, Math.max(campo.linhas, linhasDoTexto(texto)))}
                    maxLength={20000}
                    defaultValue={texto}
                    placeholder={`Exemplo:\n${campo.exemplo}`}
                    className={`${CLASSE_CAMPO_TEXTAREA} ${paraODono ? "!text-base" : ""}`}
                  />
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}
