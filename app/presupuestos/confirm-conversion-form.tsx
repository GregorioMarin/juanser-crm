"use client";

import type { FormEvent } from "react";

export function ConfirmConversionForm({ action, presupuestoId, enabled, detail }: { action: (formData: FormData) => void | Promise<void>; presupuestoId: number; enabled: boolean; detail: string }) {
  function confirm(event: FormEvent<HTMLFormElement>) {
    if (!window.confirm(`Confirmar conversión a cliente?\n\n${detail}`)) event.preventDefault();
  }
  return <form action={action} onSubmit={confirm}>
    <input type="hidden" name="presupuestoId" value={presupuestoId} />
    <button disabled={!enabled} className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white transition enabled:hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-neutral-300 disabled:text-neutral-600">
      Convertir en cliente
    </button>
  </form>;
}
