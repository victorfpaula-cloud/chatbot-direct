"use client";

// Campo de data que já vai pro dia escolhido assim que a pessoa troca (sem botão "Ver esse dia").
export default function SeletorDeDia({ valor }: { valor: string }) {
  return (
    <input
      id="data-reservas"
      type="date"
      name="data"
      defaultValue={valor}
      onChange={(e) => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) {
          window.location.href = `/contas/reservas?data=${e.target.value}`;
        }
      }}
      className="mt-0.5 w-full min-w-0 bg-transparent text-center text-xs text-indigo-200 [color-scheme:dark] focus:outline-none"
    />
  );
}
