/** Cada círculo é um produto; a área acompanha quantas conversas falaram dele. */
export function Bolhas({ itens }: { itens: { chave: string; rotulo: string; total: number }[] }) {
  const maior = Math.max(1, ...itens.map((i) => i.total));
  const postas: { x: number; y: number; r: number; item: (typeof itens)[number] }[] = [];
  for (const item of itens) {
    // Raio mínimo para o nome caber; do maior para o menor, a partir do centro.
    const r = Math.max(13 + Math.max(...item.rotulo.split(" ").map((p) => p.length)) * 2.1, 62 * Math.sqrt(item.total / maior));
    let x = 0, y = 0;
    for (let passo = 0; passo < 4000; passo++) {
      const giro = passo * 0.35, raio = passo * 0.16;
      x = Math.cos(giro) * raio * 1.25; y = Math.sin(giro) * raio * 0.9;
      if (postas.every((p) => Math.hypot(p.x - x, p.y - y) >= p.r + r + 4)) break;
    }
    postas.push({ x, y, r, item });
  }
  const esq = Math.min(...postas.map((p) => p.x - p.r)), dir = Math.max(...postas.map((p) => p.x + p.r));
  const cima = Math.min(...postas.map((p) => p.y - p.r)), baixo = Math.max(...postas.map((p) => p.y + p.r));
  const v = (k: number) => k.toFixed(1);
  return (
    <svg viewBox={`${v(esq - 2)} ${v(cima - 2)} ${v(dir - esq + 4)} ${v(baixo - cima + 4)}`} role="img" className="mx-auto max-h-[340px] w-full" style={{ maxWidth: (dir - esq) * 1.35 }}
      aria-label={itens.map((i) => `${i.rotulo}: ${i.total}`).join(", ")}>
      {postas.map(({ x, y, r, item }, i) => {
        const palavras = item.rotulo.length > 10 ? item.rotulo.split(/ (?=\S+$)/) : [item.rotulo];
        const letra = Math.min(17, Math.max(10.5, r / 3.6)), numero = Math.min(28, Math.max(12, r / 2.2));
        const topo = y - ((palavras.length * letra + numero) / 2) + letra * 0.85;
        return (
          <g key={item.chave} textAnchor="middle">
            <circle cx={v(x)} cy={v(y)} r={v(r)} fill="#6366f1" fillOpacity={i === 0 ? 1 : 0.28 + 0.3 * (item.total / maior)} />
            {palavras.map((p, k) => <text key={k} x={v(x)} y={v(topo + k * letra)} fontSize={v(letra)} fill="#fff">{p}</text>)}
            <text x={v(x)} y={v(topo + (palavras.length - 1) * letra + numero * 0.98)} fontSize={v(numero)} fontWeight="600" fill="#fff">{item.total}</text>
          </g>
        );
      })}
    </svg>
  );
}
