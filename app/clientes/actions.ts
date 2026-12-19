"use server";

import { rm } from "fs/promises";
import path from "path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/app/lib/prisma";
import { uploadsRootDir } from "@/app/lib/uploads";
import { importePendienteParaConvertir, totalPagadoParaConversion } from "@/app/presupuestos/conversion";

function requiredClienteId(formData: FormData) {
  const id = Number(formData.get("clienteId"));
  if (!Number.isInteger(id) || id < 1) {
    throw new Error("Cliente no valido.");
  }

  return id;
}

function clienteUploadsDir(clienteId: number) {
  const rootDir = uploadsRootDir();
  const uploadDir = path.resolve(rootDir, "clientes", String(clienteId));
  const relativeToRoot = path.relative(rootDir, uploadDir);

  if (relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) {
    throw new Error("Ruta de uploads de cliente no valida.");
  }

  return uploadDir;
}

async function deleteClienteUploads(clienteId: number) {
  const uploadDir = clienteUploadsDir(clienteId);

  await rm(uploadDir, { recursive: true, force: true }).catch((error) => {
    console.error("Error al borrar archivos fisicos del cliente", {
      clienteId,
      uploadDir,
      error,
    });
  });
}

export async function deleteCliente(formData: FormData) {
  const clienteId = requiredClienteId(formData);
  const cliente = await prisma.cliente.findUnique({
    where: { id: clienteId },
    select: {
      id: true,
      presupuestos: {
        select: { id: true },
      },
    },
  });

  if (!cliente) {
    throw new Error("Cliente no encontrado.");
  }

  const presupuestoIds = cliente.presupuestos.map((presupuesto) => presupuesto.id);

  await prisma.$transaction([
    prisma.presupuestoLinea.deleteMany({
      where: { presupuestoId: { in: presupuestoIds } },
    }),
    prisma.presupuesto.deleteMany({
      where: { clienteId },
    }),
    prisma.seguimiento.deleteMany({
      where: { clienteId },
    }),
    prisma.actividadCliente.deleteMany({
      where: { clienteId },
    }),
    prisma.fotoCliente.deleteMany({
      where: { clienteId },
    }),
    prisma.cliente.delete({
      where: { id: clienteId },
    }),
  ]);

  await deleteClienteUploads(clienteId);

  revalidatePath("/clientes");
  revalidatePath("/clientes/perdidos");
  revalidatePath("/");
  revalidatePath(`/clientes/${clienteId}`);
  revalidatePath("/presupuestos");

  redirect("/clientes?clienteEliminado=1");
}

export async function convertirPresupuestoEnCliente(formData: FormData) {
  const presupuestoId = Number(formData.get("presupuestoId"));
  if (!Number.isInteger(presupuestoId) || presupuestoId < 1) throw new Error("Presupuesto inválido.");
  const quote = await prisma.presupuesto.findUnique({
    where: { id: presupuestoId },
    include: { pagosCuenta: { select: { importe: true } }, cliente: { include: { pagosCuenta: { select: { importe: true, presupuestoId: true } }, _count: { select: { presupuestos: true } } } } },
  });
  if (!quote) throw new Error("Presupuesto no encontrado.");
  if (quote.estado !== "ACEPTADO") throw new Error("Solo se puede convertir un presupuesto aceptado.");
  const total = Number(quote.totalConIva) || Number(quote.importe);
  if (!(total > 0)) throw new Error("El importe aceptado debe ser superior a cero.");
  const linked = quote.pagosCuenta.reduce((sum, payment) => sum + Number(payment.importe), 0);
  const unassigned = quote.cliente._count.presupuestos === 1
    ? quote.cliente.pagosCuenta.filter(payment => payment.presupuestoId === null).reduce((sum, payment) => sum + Number(payment.importe), 0)
    : 0;
  const paid = totalPagadoParaConversion(quote.cliente._count.presupuestos, linked, unassigned);
  const missing = importePendienteParaConvertir(total, paid);
  if (missing > 0) throw new Error(`Faltan ${new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(missing)} para alcanzar el anticipo mínimo.`);
  const changed = await prisma.$transaction(async tx => {
    const result = await tx.cliente.updateMany({ where: { id: quote.clienteId, clasificacion: "PRESUPUESTO" }, data: { clasificacion: "CLIENTE", fechaConversion: new Date(), ...(quote.cliente.estadoProduccion === "NO_APLICA" ? { estadoProduccion: "PENDIENTE_PEDIR_MATERIALES" } : {}) } });
    if (result.count !== 1) return false;
    await tx.actividadCliente.create({ data: { clienteId: quote.clienteId, tipo: "CLIENTE_CONVERTIDO_DESDE_PRESUPUESTO", descripcion: `Cliente convertido desde presupuesto ${quote.numero}. Aceptado: ${total.toFixed(2)} €, cobrado: ${paid.toFixed(2)} €.` } });
    return true;
  });
  if (!changed) throw new Error("Esta ficha ya fue convertida o clasificada como cliente.");
  revalidatePath("/clientes");
  revalidatePath(`/clientes/${quote.clienteId}`);
  revalidatePath("/");
  redirect(`/clientes/${quote.clienteId}?convertido=1`);
}
