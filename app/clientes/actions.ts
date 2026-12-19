"use server";

import { rm } from "fs/promises";
import path from "path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/app/lib/prisma";
import { uploadsRootDir } from "@/app/lib/uploads";
import { importePendienteParaConvertir, totalPagadoParaConversion } from "@/app/presupuestos/conversion";
import { presupuestoNumeroLockKey, generatePresupuestoNumero } from "@/app/lib/presupuesto-numero";
import { requireAuthenticatedUser } from "@/app/lib/auth";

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

export async function registrarEntradaYConvertirDesdeListado(formData: FormData) {
  await requireAuthenticatedUser();
  const clienteId = Number(formData.get("clienteId"));
  const presupuestoId = Number(formData.get("presupuestoId")) || null;
  const total = parsePositiveAmount(formData.get("importeTotal"), "Importe total");
  const recibido = parsePositiveAmount(formData.get("importeCobrado"), "Importe cobrado", true);
  const fechaPagoRaw = String(formData.get("fechaCobro") ?? "");
  const fechaPago = new Date(`${fechaPagoRaw}T12:00:00.000Z`);
  if (!Number.isInteger(clienteId) || clienteId < 1 || Number.isNaN(fechaPago.getTime())) {
    throw new Error("Datos de cobro inválidos.");
  }
  const metodoPago = String(formData.get("metodoPago"));
  if (!["Transferencia", "Efectivo", "Tarjeta", "Bizum", "Otro"].includes(metodoPago)) {
    throw new Error("Método de pago inválido.");
  }

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Cliente" WHERE id = ${clienteId} FOR UPDATE`;
    const cliente = await tx.cliente.findUnique({
      where: { id: clienteId },
      include: {
        presupuestos: {
          orderBy: { fecha: "desc" },
          include: { pagosCuenta: true },
        },
        pagosCuenta: true,
      },
    });
    if (!cliente) throw new Error("Solicitud no encontrada.");
    if (cliente.clasificacion !== "PRESUPUESTO" || cliente.fechaConversion) {
      throw new Error("Esta solicitud ya fue convertida.");
    }

    let quote = presupuestoId
      ? cliente.presupuestos.find((item) => item.id === presupuestoId)
      : cliente.presupuestos[0];
    if (presupuestoId && !quote) throw new Error("El presupuesto no pertenece a esta solicitud.");

    const quoteCount = cliente.presupuestos.length;
    const paidLinked = quote?.pagosCuenta.reduce((sum, payment) => sum + Number(payment.importe), 0) ?? 0;
    const paidUnlinked = quoteCount <= 1
      ? cliente.pagosCuenta.filter((payment) => payment.presupuestoId === null).reduce((sum, payment) => sum + Number(payment.importe), 0)
      : 0;
    const paid = totalPagadoParaConversion(quoteCount, paidLinked, paidUnlinked);
    if (recibido < paid) throw new Error("El importe cobrado no puede ser inferior a pagos ya registrados.");
    const missing = importePendienteParaConvertir(total, recibido);
    if (missing > 0) throw new Error(`Faltan ${missing.toFixed(2)} € para cubrir el anticipo del 50 %.`);

    const conversionDate = new Date();
    if (!quote) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${presupuestoNumeroLockKey})`;
      const numero = await generatePresupuestoNumero(conversionDate, tx);
      quote = await tx.presupuesto.create({
        data: {
          clienteId,
          numero,
          titulo: cliente.nombre,
          descripcion: "Presupuesto registrado desde la conversión de solicitud.",
          importe: total.toFixed(2),
          totalConIva: total.toFixed(2),
          estado: "ACEPTADO",
          fecha: conversionDate,
        },
        include: { pagosCuenta: true },
      });
    } else {
      await tx.presupuesto.update({
        where: { id: quote.id },
        data: { estado: "ACEPTADO", importe: total.toFixed(2), totalConIva: total.toFixed(2) },
      });
    }

    const delta = Math.round((recibido - paid) * 100) / 100;
    if (delta > 0) {
      await tx.pagoCuenta.create({
        data: {
          clienteId,
          presupuestoId: quote.id,
          concepto: `Entrada 50 % · ${quote.numero}`,
          importe: delta.toFixed(2),
          fechaPago,
          metodoPago: metodoPago as "Transferencia" | "Efectivo" | "Tarjeta" | "Bizum" | "Otro",
        },
      });
    }

    await tx.cliente.update({
      where: { id: clienteId },
      data: {
        clasificacion: "CLIENTE",
        fechaConversion: conversionDate,
        importeAceptado: total.toFixed(2),
        estado: "ACEPTADO",
        ...(cliente.estadoProduccion === "NO_APLICA" ? { estadoProduccion: "PENDIENTE_PEDIR_MATERIALES" } : {}),
      },
    });
    await tx.actividadCliente.create({
      data: {
        clienteId,
        tipo: "CLIENTE_CONVERTIDO_DESDE_PRESUPUESTO",
        descripcion: `Solicitud convertida desde ${quote.numero}. Aceptado ${total.toFixed(2)} €, cobrado ${recibido.toFixed(2)} €.${delta > 0 ? ` Pago registrado ${delta.toFixed(2)} €.` : " Pago existente reutilizado."}`,
      },
    });
    return { clienteId };
  }, { isolationLevel: "Serializable" });

  revalidatePath("/clientes");
  revalidatePath(`/clientes/${result.clienteId}`);
  revalidatePath("/");
  redirect("/clientes?vista=clientes&convertido=1");
}

function parsePositiveAmount(value: FormDataEntryValue | null, label: string, allowZero = false) {
  if (typeof value !== "string") throw new Error(`${label} inválido.`);
  const normalized = value.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) throw new Error(`${label} inválido.`);
  const amount = Number(normalized);
  if (allowZero ? amount < 0 : amount <= 0) {
    throw new Error(`${label} debe ser ${allowZero ? "cero o superior" : "superior a cero"}.`);
  }
  return amount;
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
