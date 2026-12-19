"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";

type Option = { id: number; numero: string; estado: string; importe: number; pagos: number };

function money(value: number) {
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(value);
}

export function EntradaConversionDialog({ action, clienteId, nombre, presupuestos, legacyTotal, pagosSinPresupuesto, countPresupuestos }: {
  action: (formData: FormData) => void | Promise<void>;
  clienteId: number;
  nombre: string;
  presupuestos: Option[];
  legacyTotal: number;
  pagosSinPresupuesto: number;
  countPresupuestos: number;
}) {
  const first = presupuestos.length === 1 ? presupuestos[0] : undefined;
  const dialog = useRef<HTMLDialogElement>(null);
  const [selectedId, setSelectedId] = useState(first?.id.toString() ?? "");
  const selected = presupuestos.find((quote) => quote.id.toString() === selectedId);
  const existingPaid = (selected?.pagos ?? 0) + (countPresupuestos <= 1 ? pagosSinPresupuesto : 0);
  const [totalRaw, setTotalRaw] = useState(String(selected?.importe || legacyTotal || ""));
  const total = Number(totalRaw.replace(",", ".")) || 0;
  const minimum = Math.ceil(total * 50) / 100;
  const [receivedRaw, setReceivedRaw] = useState(String(Math.max(existingPaid, minimum)));
  const received = Number(receivedRaw.replace(",", ".")) || 0;
  const pending = Math.max(0, Math.round((total - received) * 100) / 100);
  const canSubmit = (presupuestos.length <= 1 || Boolean(selected)) && total > 0 && received >= minimum && received >= existingPaid;
  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);

  function chooseQuote(id: string) {
    setSelectedId(id);
    const option = presupuestos.find((quote) => quote.id.toString() === id);
    const nextTotal = option?.importe || legacyTotal;
    setTotalRaw(nextTotal ? String(nextTotal) : "");
    const nextPaid = (option?.pagos ?? 0) + (countPresupuestos <= 1 ? pagosSinPresupuesto : 0);
    setReceivedRaw(String(Math.max(nextPaid, Math.ceil(nextTotal * 50) / 100)));
  }

  function preventInvalid(event: FormEvent<HTMLFormElement>) {
    if (!canSubmit) event.preventDefault();
  }

  return <div className="text-left">
    <button type="button" onClick={() => dialog.current?.showModal()} className="inline-flex cursor-pointer items-center justify-center rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
      Entrada cobrada · Pasar a cliente
    </button>
    <dialog ref={dialog} className="m-auto max-h-[90dvh] w-[min(92vw,30rem)] overflow-y-auto rounded-lg border border-neutral-300 bg-white p-0 text-left shadow-xl backdrop:bg-neutral-950/40">
    <form action={action} onSubmit={preventInvalid} className="grid gap-3 p-5">
      <h3 className="text-base font-semibold text-neutral-950">Confirmar entrada y convertir</h3>
      <input type="hidden" name="clienteId" value={clienteId} />
      {selected && <input type="hidden" name="presupuestoId" value={selected.id} />}
      {presupuestos.length > 1 && <label className="grid gap-1 text-sm font-medium">Presupuesto asociado<select className="w-full rounded-md border border-neutral-300 px-3 py-2" value={selectedId} onChange={(event) => chooseQuote(event.target.value)}><option value="">Seleccionar presupuesto</option>{presupuestos.map((quote) => <option key={quote.id} value={quote.id}>{quote.numero} · {quote.estado}</option>)}</select></label>}
      <label className="grid gap-1 text-sm font-medium">Nombre del cliente<input className="w-full rounded-md border border-neutral-300 bg-neutral-100 px-3 py-2" value={nombre} readOnly /></label>
      <label className="grid gap-1 text-sm font-medium">Importe total del presupuesto aceptado<input name="importeTotal" className="w-full rounded-md border border-neutral-300 px-3 py-2" type="number" min="0.01" step="0.01" required value={totalRaw} onChange={(event) => { setTotalRaw(event.target.value); setReceivedRaw((previous) => String(Math.max(Number(previous) || 0, Math.ceil((Number(event.target.value) || 0) * 50) / 100))); }} /></label>
      <p className="text-sm text-neutral-700">Entrada del 50 % <strong>{money(minimum)}</strong></p>
      <label className="grid gap-1 text-sm font-medium">Importe realmente cobrado<input name="importeCobrado" className="w-full rounded-md border border-neutral-300 px-3 py-2" type="number" min={existingPaid} step="0.01" required value={receivedRaw} onChange={(event) => setReceivedRaw(event.target.value)} /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1 text-sm font-medium">Fecha de cobro<input name="fechaCobro" type="date" required defaultValue={today} className="w-full rounded-md border border-neutral-300 px-3 py-2" /></label>
        <label className="grid gap-1 text-sm font-medium">Método de pago<select name="metodoPago" required defaultValue="Transferencia" className="w-full rounded-md border border-neutral-300 px-3 py-2">{["Transferencia", "Efectivo", "Tarjeta", "Bizum", "Otro"].map((method) => <option key={method}>{method}</option>)}</select></label>
      </div>
      <p className="text-sm text-neutral-700">Importe pendiente de cobro <strong>{money(pending)}</strong></p>
      {existingPaid > 0 && <p className="text-xs text-neutral-500">Ya constan {money(existingPaid)}. Solo se registrará la diferencia.</p>}
      {!canSubmit && <p role="alert" className="text-sm text-rose-700">El cobro debe cubrir al menos el 50 % y no puede ser menor que los pagos registrados.</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => dialog.current?.close()} className="h-10 rounded-md border border-neutral-300 px-4 text-sm font-semibold">Cancelar</button>
        <button type="submit" disabled={!canSubmit} className="h-10 rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white enabled:hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-neutral-300">Confirmar y pasar a cliente</button>
      </div>
    </form>
    </dialog>
  </div>;
}
