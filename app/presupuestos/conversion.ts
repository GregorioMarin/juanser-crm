export function anticipoNecesario(importeAceptado: number) {
  if (!Number.isFinite(importeAceptado) || importeAceptado <= 0) return 0;
  return Math.ceil(importeAceptado * 50) / 100;
}

export function importePendienteParaConvertir(importeAceptado: number, importeRecibido: number) {
  return Math.max(0, Math.round((anticipoNecesario(importeAceptado) - Math.max(0, importeRecibido)) * 100) / 100);
}

export function totalPagadoParaConversion(cantidadPresupuestos: number, pagosVinculados: number, pagosSinVincular: number) {
  return Math.max(0, pagosVinculados) + (cantidadPresupuestos === 1 ? Math.max(0, pagosSinVincular) : 0);
}
