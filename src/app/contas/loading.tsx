// Não pode voltar pra raiz (src/app/loading.tsx): lá ela embrulharia também o layout de /reservas, e
// o aviso de conta pausada sairia depois da tela de carregando, em vez de no lugar dela.
export default function Loading() {
  return (
    <div className="fixed inset-x-0 top-0 z-50 h-1 overflow-hidden bg-transparent">
      <div className="h-full w-1/3 animate-cd-barra rounded-full bg-neutral-300" />
    </div>
  );
}
