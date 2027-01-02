import { arrumarBolhas, type Bolha } from "./desenho";

/** Cada círculo é um produto; a área acompanha quantas conversas falaram dele. */
export function Bolhas({ itens }: { itens: Bolha[] }) {
  const { postas, esq, dir, cima, baixo, maior } = arrumarBolhas(itens);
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
