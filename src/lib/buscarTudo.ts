const LINHAS_POR_CONSULTA = 1000;

/**
 * O banco devolve no máximo 1.000 linhas por consulta e não avisa que cortou. Busca em blocos até
 * acabar — a consulta precisa ter uma ordem fixa (desempate por id), senão uma linha pode repetir
 * ou sumir entre um bloco e outro.
 */
export async function buscarTudo<T>(
  bloco: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const linhas: T[] = [];
  for (;;) {
    const { data, error } = await bloco(linhas.length, linhas.length + LINHAS_POR_CONSULTA - 1);
    if (error) throw new Error(error.message);
    linhas.push(...(data ?? []));
    if ((data ?? []).length < LINHAS_POR_CONSULTA) return linhas;
  }
}
