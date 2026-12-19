import { revalidatePath } from "next/cache";
import { prisma } from "@/app/lib/prisma";

export type ActividadClienteTipo =
  | "CLIENTE_CREADO"
  | "ESTADO_CAMBIADO"
  | "PRESUPUESTO_CREADO"
  | "PRESUPUESTO_EDITADO"
  | "PRESUPUESTO_ELIMINADO"
  | "PAGO_CUENTA_REGISTRADO"
  | "PAGO_CUENTA_ELIMINADO"
  | "SEGUIMIENTO_CREADO"
  | "IMAGEN_CLIENTE_SUBIDA"
  | "IMAGEN_JUANSER_SUBIDA"
  | "CLIENTE_CONVERTIDO_TRABAJO"
  | "CLIENTE_CONVERTIDO_DESDE_PRESUPUESTO";

export async function registrarActividadCliente({
  clienteId,
  tipo,
  descripcion,
  usuario,
}: {
  clienteId: number;
  tipo: ActividadClienteTipo;
  descripcion: string;
  usuario?: string | null;
}) {
  await prisma.actividadCliente.create({
    data: {
      clienteId,
      tipo,
      descripcion,
      usuario: usuario ?? null,
    },
  });

  revalidatePath("/");
}
