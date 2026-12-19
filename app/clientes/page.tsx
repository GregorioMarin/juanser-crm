import Link from "next/link";
import { revalidatePath } from "next/cache";
import { connection } from "next/server";
import { PhoneContactActions } from "@/app/contact-actions";
import { ClienteEstadoFields } from "@/app/clientes/cliente-estado-fields";
import { DeleteClienteForm } from "@/app/clientes/delete-cliente-form";
import {
  estadoComercialLabel,
  estadoComercialStyles,
  estadoProduccionForComercial,
  estadoProduccionLabel,
  estadoProduccionNoAplica,
  estadoProduccionStyles,
  estadosComerciales,
  estadosProduccion,
  isEstadoComercial,
  isEstadoProduccion,
  isEstadoProduccionReal,
  type EstadoComercial,
  type EstadoProduccion,
} from "@/app/clientes/estados";
import { LocalidadField } from "@/app/clientes/localidad-field";
import { localidades } from "@/app/clientes/localidades";
import {
  motivosRechazo,
} from "@/app/clientes/motivos-rechazo";
import { registrarActividadCliente } from "@/app/lib/actividad";
import { prisma } from "@/app/lib/prisma";
import { Prisma } from "@/app/generated/prisma/client";
import { EntradaConversionDialog } from "@/app/clientes/entrada-conversion-dialog";
import { registrarEntradaYConvertirDesdeListado } from "@/app/clientes/actions";

const origenesContacto = [
  "WhatsApp",
  "Teléfono",
  "Email",
  "Formulario web",
  "Visita presencial",
  "Otro",
] as const;

const tiposCliente = [
  "Usuario final",
  "Arquitecto",
  "Constructora",
  "Tienda",
  "Otros",
] as const;

const inputClass =
  "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950 outline-none transition placeholder:text-neutral-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100";

const labelClass = "text-sm font-medium text-neutral-700";

function optionalString(formData: FormData, key: string) {
  const value = formData.get(key);
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function requiredString(formData: FormData, key: string) {
  const value = optionalString(formData, key);
  if (!value) {
    throw new Error(`El campo ${key} es obligatorio.`);
  }

  return value;
}

function estadoComercialValue(formData: FormData) {
  const value = optionalString(formData, "estadoComercial") ?? estadosComerciales[0];
  if (!isEstadoComercial(value)) {
    throw new Error("Estado comercial no valido.");
  }

  return value;
}

function estadoProduccionValue(formData: FormData, estadoComercial: string) {
  if (estadoComercial !== "ACEPTADO") {
    return estadoProduccionNoAplica;
  }

  const value = optionalString(formData, "estadoProduccion");
  if (!isEstadoProduccionReal(value)) {
    throw new Error("Estado de produccion no valido.");
  }

  return value;
}

function origenContactoValue(formData: FormData) {
  const value = optionalString(formData, "origenContacto") ?? "WhatsApp";
  if (!origenesContacto.includes(value as (typeof origenesContacto)[number])) {
    throw new Error("Origen del contacto no valido.");
  }

  return value;
}

function tipoClienteValue(formData: FormData) {
  const value = optionalString(formData, "tipoCliente") ?? "Usuario final";
  if (!tiposCliente.includes(value as (typeof tiposCliente)[number])) {
    throw new Error("Tipo de cliente no valido.");
  }

  return value;
}

function motivoRechazoValue(formData: FormData, estadoComercial: string) {
  if (estadoComercial !== "PERDIDO") {
    return null;
  }

  const value = optionalString(formData, "motivoRechazo") ?? motivosRechazo[0];
  if (!motivosRechazo.includes(value as (typeof motivosRechazo)[number])) {
    throw new Error("Motivo de rechazo no valido.");
  }

  return value;
}

function localidadValue(formData: FormData) {
  const selected = optionalString(formData, "localidadSeleccionada");
  console.log("[Clientes] Localidad recibida en Server Action", selected);
  if (!selected) {
    throw new Error("Localidad no recibida.");
  }

  if (!localidades.includes(selected as (typeof localidades)[number])) {
    throw new Error("Localidad no valida.");
  }

  if (selected === "Otro") {
    return requiredString(formData, "localidadOtro");
  }

  return selected;
}

function optionalDate(formData: FormData, key: string) {
  const value = optionalString(formData, key);
  if (!value) {
    return null;
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`La fecha ${key} no es valida.`);
  }

  return date;
}

function presupuestoValue(formData: FormData, key = "presupuesto") {
  const value = optionalString(formData, key);
  if (!value) {
    return null;
  }

  const normalized = value.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new Error(`El campo ${key} debe ser un importe valido.`);
  }

  return normalized;
}

function datosContacto(formData: FormData) {
  return {
    nombre: requiredString(formData, "nombre"),
    telefono: optionalString(formData, "telefono"),
    email: optionalString(formData, "email"),
    direccion: optionalString(formData, "direccion"),
    localidad: localidadValue(formData),
  };
}

function clienteData(formData: FormData) {
  const estado = estadoComercialValue(formData);

  return {
    ...datosContacto(formData),
    origenContacto: origenContactoValue(formData),
    tipoCliente: tipoClienteValue(formData),
    motivoRechazo: motivoRechazoValue(formData, estado),
    estadoProduccion: estadoProduccionValue(formData, estado),
    fechaMedicion: optionalDate(formData, "fechaMedicion"),
    fechaInstalacion: optionalDate(formData, "fechaInstalacion"),
    importeAceptado: presupuestoValue(formData, "importeAceptado"),
    presupuesto: presupuestoValue(formData),
    fechaAlta: optionalDate(formData, "fechaAlta") ?? new Date(),
    fechaSeguimiento: optionalDate(formData, "fechaSeguimiento"),
    estado,
    observaciones: optionalString(formData, "observaciones"),
  };
}

async function createCliente(formData: FormData) {
  "use server";

  const data = clienteData(formData);
  console.log("[Clientes] Localidad que se escribe en Prisma", data.localidad);
  const cliente = await prisma.cliente.create({
    data: { ...data, clasificacion: formData.get("vista") === "clientes" ? "CLIENTE" : "PRESUPUESTO" },
    select: {
      id: true,
      localidad: true,
    },
  });
  console.log("[Clientes] Localidad escrita en Prisma", {
    clienteId: cliente.id,
    localidad: cliente.localidad,
  });
  await registrarActividadCliente({
    clienteId: cliente.id,
    tipo: "CLIENTE_CREADO",
    descripcion: "Cliente creado",
  });

  revalidatePath("/clientes");
  revalidatePath("/clientes/perdidos");
}

async function getClientes(
  query: string,
  estadoComercial: EstadoComercial | null,
  estadoProduccion: EstadoProduccion | null,
  vistaClientes: boolean,
) {
  const andFilters: Prisma.ClienteWhereInput[] = [vistaClientes
    ? { clasificacion: "CLIENTE", fechaConversion: { not: null }, actividades: { some: { tipo: "CLIENTE_CONVERTIDO_DESDE_PRESUPUESTO" } } }
    : { OR: [{ clasificacion: "PRESUPUESTO" }, { estadoProduccion: { not: estadoProduccionNoAplica } }] }];

  if (query) {
    andFilters.push({
      OR: [
        { nombre: { contains: query, mode: "insensitive" } },
        { telefono: { contains: query, mode: "insensitive" } },
      ],
    });
  }

  if (estadoComercial) {
    andFilters.push({ estado: estadoComercial });
  }

  if (estadoProduccion === estadoProduccionNoAplica) {
    andFilters.push({
      OR: [
        { estadoProduccion: estadoProduccionNoAplica },
        { estado: { not: "ACEPTADO" } },
      ],
    });
  } else if (estadoProduccion) {
    andFilters.push({
      estado: "ACEPTADO",
      estadoProduccion,
    });
  }

  return prisma.cliente.findMany({
    where: andFilters.length > 0 ? { AND: andFilters } : {},
    orderBy: vistaClientes ? { fechaConversion: "desc" } : { fechaAlta: "desc" },
    include: {
      presupuestos: { orderBy: { fecha: "desc" }, include: { pagosCuenta: true } },
      pagosCuenta: true,
      actividades: { where: { tipo: "CLIENTE_CONVERTIDO_DESDE_PRESUPUESTO" }, select: { id: true } },
    },
  });
}

type Cliente = Awaited<ReturnType<typeof getClientes>>[number];
type ClienteFormDefaults = {
  nombre?: string | null;
  telefono?: string | null;
  email?: string | null;
  direccion?: string | null;
  localidad?: string | null;
  origenContacto?: string | null;
  tipoCliente?: string | null;
  presupuesto?: string | null;
  importeAceptado?: string | null;
  fechaAlta?: Date | null;
  fechaSeguimiento?: Date | null;
  fechaMedicion?: Date | null;
  fechaInstalacion?: Date | null;
  estado?: string | null;
  estadoProduccion?: string | null;
  motivoRechazo?: string | null;
  observaciones?: string | null;
};
function Field({
  label,
  name,
  type = "text",
  defaultValue,
  required,
  step,
}: {
  label: string;
  name: string;
  type?: string;
  defaultValue?: string | null;
  required?: boolean;
  step?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className={labelClass}>{label}</span>
      <input
        className={inputClass}
        name={name}
        type={type}
        defaultValue={defaultValue ?? ""}
        required={required}
        step={step}
      />
    </label>
  );
}

function EstadoSelect({
  defaultEstadoComercial,
  defaultEstadoProduccion,
  defaultMotivoRechazo,
}: {
  defaultEstadoComercial?: string | null;
  defaultEstadoProduccion?: string | null;
  defaultMotivoRechazo?: string | null;
}) {
  const currentComercial = isEstadoComercial(defaultEstadoComercial)
    ? defaultEstadoComercial
    : estadosComerciales[0];
  const currentProduccion = isEstadoProduccion(defaultEstadoProduccion)
    ? estadoProduccionForComercial(currentComercial, defaultEstadoProduccion)
    : estadoProduccionForComercial(currentComercial);

  return (
    <ClienteEstadoFields
      estadosComerciales={estadosComerciales}
      estadosProduccion={estadosProduccion}
      motivosRechazo={motivosRechazo}
      defaultEstadoComercial={currentComercial}
      defaultEstadoProduccion={currentProduccion}
      defaultMotivoRechazo={defaultMotivoRechazo}
    />
  );
}

function OptionSelect<const T extends readonly string[]>({
  label,
  name,
  options,
  defaultValue,
}: {
  label: string;
  name: string;
  options: T;
  defaultValue?: string | null;
}) {
  const current = options.includes(defaultValue ?? "")
    ? (defaultValue as T[number])
    : options[0];

  return (
    <label className="flex flex-col gap-1.5">
      <span className={labelClass}>{label}</span>
      <select className={inputClass} name={name} defaultValue={current}>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

async function crearSolicitud(
  origenContacto: string | null,
  observaciones: string | null,
  formData: FormData,
) {
  "use server";
  await prisma.cliente.create({
    data: {
      ...datosContacto(formData),
      origenContacto,
      observaciones,
      actividades: { create: { tipo: "CLIENTE_CREADO", descripcion: "Solicitud de presupuesto creada" } },
    },
  });
  revalidatePath("/clientes");
  revalidatePath("/");
}

function ClienteForm({
  action,
  cliente,
  defaults,
  submitLabel,
  vistaClientes = false,
}: {
  action: (formData: FormData) => Promise<void>;
  cliente?: Cliente;
  defaults?: ClienteFormDefaults;
  submitLabel: string;
  vistaClientes?: boolean;
}) {
  const values = cliente ?? defaults;

  return (
    <form action={action} className="grid gap-4">
      {vistaClientes ? <input type="hidden" name="vista" value="clientes" /> : null}
      {cliente ? <input type="hidden" name="id" value={cliente.id} /> : null}
      <div className={vistaClientes ? "grid gap-4 md:grid-cols-2 xl:grid-cols-3" : "grid gap-4 md:grid-cols-3"}>
        <Field
          label="Nombre"
          name="nombre"
          defaultValue={values?.nombre}
          required
        />
        <Field
          label={vistaClientes ? "Telefono" : "Teléfono"}
          name="telefono"
          type="tel"
          defaultValue={values?.telefono}
        />
        <Field
          label="Email"
          name="email"
          type="email"
          defaultValue={values?.email}
        />
        <Field
          label={vistaClientes ? "Direccion" : "Dirección"}
          name="direccion"
          defaultValue={values?.direccion}
        />
        <LocalidadField
          key={values?.localidad ?? "localidad-vacia"}
          localidades={localidades}
          defaultValue={values?.localidad}
        />
        {vistaClientes && (<>
          <OptionSelect
            label="Origen del contacto"
            name="origenContacto"
            options={origenesContacto}
            defaultValue={values?.origenContacto}
          />
          <OptionSelect
            label="Tipo de cliente"
            name="tipoCliente"
            options={tiposCliente}
            defaultValue={
              cliente ? cliente.tipoCliente ?? cliente.tipoTrabajo : values?.tipoCliente
            }
          />
          <Field
            label="Presupuesto (€)"
            name="presupuesto"
            type="number"
            step="0.01"
            defaultValue={cliente ? cliente.presupuesto?.toString() : defaults?.presupuesto}
          />
          <Field
            label="Importe aceptado (€)"
            name="importeAceptado"
            type="number"
            step="0.01"
            defaultValue={
              cliente ? cliente.importeAceptado?.toString() : defaults?.importeAceptado
            }
          />
          <Field
            label="Fecha de alta"
            name="fechaAlta"
            type="date"
            defaultValue={toDateInputValue(values?.fechaAlta)}
          />
          <Field
            label="Fecha de seguimiento"
            name="fechaSeguimiento"
            type="date"
            defaultValue={toDateInputValue(values?.fechaSeguimiento)}
          />
          <Field
            label="Fecha de medición"
            name="fechaMedicion"
            type="date"
            defaultValue={toDateInputValue(values?.fechaMedicion)}
          />
          <Field
            label="Fecha de instalación"
            name="fechaInstalacion"
            type="date"
            defaultValue={toDateInputValue(values?.fechaInstalacion)}
          />
          <EstadoSelect
            defaultEstadoComercial={values?.estado}
            defaultEstadoProduccion={values?.estadoProduccion}
            defaultMotivoRechazo={values?.motivoRechazo}
          />
        </>)}
      </div>
      {vistaClientes && (<>
        <label className="flex flex-col gap-1.5">
          <span className={labelClass}>Observaciones</span>
          <textarea
            className={`${inputClass} min-h-24 resize-y`}
            name="observaciones"
            defaultValue={values?.observaciones ?? ""}
          />
        </label>
      </>)}
      <div>
        <button
          type="submit"
          className="inline-flex h-10 items-center justify-center rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white transition hover:bg-emerald-800"
        >
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

function toDateInputValue(date?: Date | null) {
  return date ? date.toISOString().slice(0, 10) : "";
}

function formatDate(date?: Date | null) {
  if (!date) {
    return "-";
  }

  return new Intl.DateTimeFormat("es-ES", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

function formatCurrency(value: unknown) {
  if (!value) {
    return "-";
  }

  return new Intl.NumberFormat("es-ES", {
    style: "currency",
    currency: "EUR",
  }).format(Number(value));
}

function displayTipoCliente(cliente: Pick<Cliente, "tipoCliente" | "tipoTrabajo">) {
  return cliente.tipoCliente || cliente.tipoTrabajo || "-";
}

function displayEstadoProduccion(
  cliente: Pick<Cliente, "estado" | "estadoProduccion">,
) {
  return estadoProduccionForComercial(cliente.estado, cliente.estadoProduccion);
}

function estadoComercialClass(estado: string) {
  return (
    estadoComercialStyles[estado as EstadoComercial] ??
    "bg-neutral-100 text-neutral-800 ring-neutral-200"
  );
}

function estadoProduccionClass(estado: string) {
  return (
    estadoProduccionStyles[estado as EstadoProduccion] ??
    "bg-neutral-100 text-neutral-800 ring-neutral-200"
  );
}

function EstadoBadge({
  estado,
  tipo,
}: {
  estado: string;
  tipo: "comercial" | "produccion";
}) {
  const className =
    tipo === "comercial"
      ? estadoComercialClass(estado)
      : estadoProduccionClass(estado);
  const label =
    tipo === "comercial"
      ? estadoComercialLabel(estado)
      : estadoProduccionLabel(estado);

  return (
    <span
      className={`inline-flex min-w-28 max-w-40 items-center justify-center whitespace-normal break-words rounded-full px-2.5 py-1 text-center text-xs font-semibold leading-tight ring-1 ${className}`}
    >
      {label}
    </span>
  );
}

function EmptyState({ hasFilters, vistaClientes }: { hasFilters: boolean; vistaClientes: boolean }) {
  return (
    <div className="rounded-md border border-dashed border-neutral-300 bg-white p-8 text-center">
      <p className="text-base font-semibold text-neutral-950">
        {hasFilters ? "No hay registros con esos filtros" : vistaClientes ? "Todavía no hay clientes convertidos" : "Todavía no hay solicitudes"}
      </p>
      <p className="mt-2 text-sm text-neutral-500">
        {hasFilters
          ? "Prueba con otra búsqueda."
          : vistaClientes ? "Los clientes aparecerán aquí al convertir una solicitud desde Presupuestos." : "Crea la primera solicitud con el formulario superior."}
      </p>
    </div>
  );
}

function SearchForm({
  query,
  estadoComercial,
  estadoProduccion,
  vistaClientes,
}: {
  query: string;
  estadoComercial: EstadoComercial | null;
  estadoProduccion: EstadoProduccion | null;
  vistaClientes: boolean;
}) {
  return (
    <form action="/clientes" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_220px_240px_auto]">
      {vistaClientes ? <input type="hidden" name="vista" value="clientes" /> : null}
      <input
        className={inputClass}
        name="q"
        type="search"
        defaultValue={query}
        placeholder="Buscar por nombre o telefono"
      />
      <select
        className={inputClass}
        name="estadoComercial"
        defaultValue={estadoComercial ?? ""}
      >
        <option value="">Estado comercial</option>
        {estadosComerciales.map((estado) => (
          <option key={estado} value={estado}>
            {estadoComercialLabel(estado)}
          </option>
        ))}
      </select>
      <select
        className={inputClass}
        name="estadoProduccion"
        defaultValue={estadoProduccion ?? ""}
      >
        <option value="">Estado producción</option>
        {estadosProduccion.map((estado) => (
          <option key={estado} value={estado}>
            {estadoProduccionLabel(estado)}
          </option>
        ))}
      </select>
      <div className="flex gap-2 sm:col-span-2 xl:col-span-1">
        <button
          type="submit"
          className="inline-flex h-10 items-center justify-center rounded-md bg-neutral-950 px-4 text-sm font-semibold text-white transition hover:bg-neutral-800"
        >
          Buscar
        </button>
        {query || estadoComercial || estadoProduccion ? (
          <Link
            href="/clientes"
            className="inline-flex h-10 items-center justify-center rounded-md border border-neutral-300 px-4 text-sm font-semibold text-neutral-800 transition hover:bg-neutral-100"
          >
            Limpiar
          </Link>
        ) : null}
      </div>
    </form>
  );
}

function successFromParam(value?: string | string[]) {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "1";
}

function ClienteEliminadoMessage() {
  return (
    <div className="rounded-md border border-emerald-200 bg-emerald-50 px-5 py-4 text-sm font-semibold text-emerald-900 shadow-sm">
      Cliente eliminado correctamente.
    </div>
  );
}

function ClienteDetails({ cliente, vistaClientes }: { cliente: Cliente; vistaClientes: boolean }) {
  return (
    <dl className="grid gap-2 text-sm text-neutral-700 sm:grid-cols-2">
      <div>
        <dt className="font-medium text-neutral-500">Telefono</dt>
        <dd>
          <PhoneContactActions telefono={cliente.telefono} />
        </dd>
      </div>
      {vistaClientes && (<>
        <div>
          <dt className="font-medium text-neutral-500">Presupuesto</dt>
          <dd>{formatCurrency(cliente.presupuesto)}</dd>
        </div>
        <div>
          <dt className="font-medium text-neutral-500">Aceptado</dt>
          <dd>{formatCurrency(cliente.importeAceptado)}</dd>
        </div>
        <div>
          <dt className="font-medium text-neutral-500">Alta</dt>
          <dd>{formatDate(cliente.fechaAlta)}</dd>
        </div>
        <div>
          <dt className="font-medium text-neutral-500">Seguimiento</dt>
          <dd>{formatDate(cliente.fechaSeguimiento)}</dd>
        </div>
        <div>
          <dt className="font-medium text-neutral-500">Medición</dt>
          <dd>{formatDate(cliente.fechaMedicion)}</dd>
        </div>
        <div>
          <dt className="font-medium text-neutral-500">Instalación</dt>
          <dd>{formatDate(cliente.fechaInstalacion)}</dd>
        </div>
      </>)}
      <div>
        <dt className="font-medium text-neutral-500">Origen</dt>
        <dd>{cliente.origenContacto || "-"}</dd>
      </div>
      <div>
        <dt className="font-medium text-neutral-500">Tipo cliente</dt>
        <dd>{displayTipoCliente(cliente)}</dd>
      </div>
      <div>
        <dt className="font-medium text-neutral-500">Localidad</dt>
        <dd>{cliente.localidad || "-"}</dd>
      </div>
      {vistaClientes && (<>
        <div>
          <dt className="font-medium text-neutral-500">Estado comercial</dt>
          <dd>{estadoComercialLabel(cliente.estado)}</dd>
        </div>
        <div>
          <dt className="font-medium text-neutral-500">Estado producción</dt>
          <dd>{estadoProduccionLabel(displayEstadoProduccion(cliente))}</dd>
        </div>
        {cliente.estado === "PERDIDO" ? (
          <div className="sm:col-span-2">
            <dt className="font-medium text-neutral-500">Motivo rechazo</dt>
            <dd>{cliente.motivoRechazo || "-"}</dd>
          </div>
        ) : null}
      </>)}
    </dl>
  );
}

function ClientesTable({ clientes, vistaClientes }: { clientes: Cliente[]; vistaClientes: boolean }) {
  return (
    <div className="hidden overflow-x-auto rounded-md border border-neutral-300 bg-white shadow-sm lg:block">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-neutral-100 text-xs font-semibold uppercase tracking-[0.12em] text-neutral-500">
          <tr>
            <th className="px-4 py-3">Alta</th>
            <th className="px-4 py-3">Cliente</th>
            <th className="px-4 py-3">Telefono</th>
            <th className="px-4 py-3">Origen</th>
            <th className="px-4 py-3">Tipo cliente</th>
            <th className="px-4 py-3">Localidad</th>
            {vistaClientes && (<>
              <th className="px-4 py-3">Presupuesto</th>
              <th className="px-4 py-3">Aceptado</th>
              <th className="px-4 py-3">Seguimiento</th>
              <th className="px-4 py-3">Medición</th>
              <th className="px-4 py-3">Instalación</th>
              <th className="min-w-36 px-4 py-3 text-center">Comercial</th>
              <th className="min-w-40 px-4 py-3 text-center">Producción</th>
            </>)}
            <th className="px-4 py-3 text-right">Acciones</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-200">
          {clientes.map((cliente) => (
            <tr key={cliente.id} className="align-top">
              <td className="whitespace-nowrap px-4 py-4 text-neutral-700">
                {formatDate(cliente.fechaAlta)}
              </td>
              <td className="px-4 py-4">
                <Link
                  href={`/clientes/${cliente.id}`}
                  className="font-semibold text-neutral-950 transition hover:text-emerald-800"
                >
                  {cliente.nombre}
                </Link>
              </td>
              <td className="px-4 py-4 text-neutral-700">
                <PhoneContactActions telefono={cliente.telefono} />
              </td>
              <td className="px-4 py-4 text-neutral-700">
                {cliente.origenContacto || "-"}
              </td>
              <td className="px-4 py-4 text-neutral-700">
                {displayTipoCliente(cliente)}
              </td>
              <td className="px-4 py-4 text-neutral-700">
                {cliente.localidad || "-"}
              </td>
              {vistaClientes && (<>
                <td className="whitespace-nowrap px-4 py-4 font-semibold text-neutral-950">
                  {formatCurrency(cliente.presupuesto)}
                </td>
                <td className="whitespace-nowrap px-4 py-4 font-semibold text-neutral-950">
                  {formatCurrency(cliente.importeAceptado)}
                </td>
                <td className="whitespace-nowrap px-4 py-4 text-neutral-700">
                  {formatDate(cliente.fechaSeguimiento)}
                </td>
                <td className="whitespace-nowrap px-4 py-4 text-neutral-700">
                  {formatDate(cliente.fechaMedicion)}
                </td>
                <td className="whitespace-nowrap px-4 py-4 text-neutral-700">
                  {formatDate(cliente.fechaInstalacion)}
                </td>
                <td className="min-w-36 px-4 py-4 text-center">
                  <EstadoBadge estado={cliente.estado} tipo="comercial" />
                  {cliente.estado === "PERDIDO" && cliente.motivoRechazo ? (
                    <p className="mt-2 text-xs font-medium text-rose-700">
                      {cliente.motivoRechazo}
                    </p>
                  ) : null}
                </td>
                <td className="min-w-40 px-4 py-4 text-center">
                  <EstadoBadge
                    estado={displayEstadoProduccion(cliente)}
                    tipo="produccion"
                  />
                </td>
              </>)}
              <td className="px-4 py-4 text-right">
                <div className="flex flex-col items-end gap-2">
                  <Link
                    href={`/clientes/${cliente.id}#editar-cliente`}
                    className="inline-flex h-9 items-center justify-center rounded-md border border-neutral-300 px-3 text-sm font-semibold text-neutral-800 transition hover:bg-neutral-100"
                  >
                    Editar
                  </Link>
                  {!vistaClientes && cliente.clasificacion === "PRESUPUESTO" ? <ConversionButton cliente={cliente} /> : null}
                  <DeleteClienteForm clienteId={cliente.id} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function amount(value: unknown) {
  return Number(value) || 0;
}

function customerTotals(cliente: Cliente) {
  const accepted = cliente.presupuestos.filter((quote) => quote.estado === "ACEPTADO" || quote.estado === "INSTALADO");
  const total = accepted.reduce((sum, quote) => sum + (amount(quote.totalConIva) || amount(quote.importe)), 0) || amount(cliente.importeAceptado);
  const linkedPaid = accepted.reduce((sum, quote) => sum + quote.pagosCuenta.reduce((quoteSum, payment) => quoteSum + amount(payment.importe), 0), 0);
  const unlinkedPaid = cliente.presupuestos.length === 1 ? cliente.pagosCuenta.filter((payment) => payment.presupuestoId === null).reduce((sum, payment) => sum + amount(payment.importe), 0) : 0;
  const paid = linkedPaid + unlinkedPaid;
  return { total, paid, pending: Math.max(0, total - paid) };
}

function CustomersTable({ clientes }: { clientes: Cliente[] }) {
  return <div className="hidden overflow-x-auto rounded-md border border-neutral-300 bg-white shadow-sm lg:block">
    <table className="w-full table-fixed border-collapse text-left text-sm">
      <colgroup><col className="w-32" /><col /><col className="w-40" /><col className="w-40" /><col className="w-36" /><col className="w-36" /><col className="w-36" /><col className="w-36" /></colgroup>
      <thead className="bg-neutral-100 text-xs font-semibold uppercase tracking-wide text-neutral-500"><tr><th className="px-3 py-3">Conversión</th><th className="px-3 py-3">Nombre</th><th className="px-3 py-3">Teléfono</th><th className="px-3 py-3">Localidad</th><th className="px-3 py-3">Importe total</th><th className="px-3 py-3">Cobrado</th><th className="px-3 py-3">Pendiente</th><th className="px-3 py-3">Acciones</th></tr></thead>
      <tbody className="divide-y divide-neutral-200">{clientes.map((cliente) => { const totals = customerTotals(cliente); return <tr key={cliente.id}>
        <td className="px-3 py-4 text-neutral-700">{formatDate(cliente.fechaConversion)}</td>
        <td className="px-3 py-4"><Link className="font-semibold text-neutral-950 hover:text-emerald-800" href={`/clientes/${cliente.id}`}>{cliente.nombre}</Link></td>
        <td className="px-3 py-4"><PhoneContactActions telefono={cliente.telefono} /></td>
        <td className="px-3 py-4">{cliente.localidad || "-"}</td>
        <td className="whitespace-nowrap px-3 py-4">{formatCurrency(totals.total)}</td>
        <td className="whitespace-nowrap px-3 py-4 font-semibold text-emerald-800">{formatCurrency(totals.paid)}</td>
        <td className="whitespace-nowrap px-3 py-4 font-semibold text-amber-800">{formatCurrency(totals.pending)}</td>
        <td className="px-3 py-4"><Link className="rounded-md border border-neutral-300 px-3 py-2 text-sm font-semibold" href={`/clientes/${cliente.id}`}>Ver ficha</Link></td>
      </tr>; })}</tbody>
    </table>
  </div>;
}

function CustomersCards({ clientes }: { clientes: Cliente[] }) {
  return <div className="grid gap-3 lg:hidden">{clientes.map((cliente) => { const totals = customerTotals(cliente); return <article key={cliente.id} className="grid gap-3 rounded-md border border-neutral-300 bg-white p-4 shadow-sm">
    <div className="flex justify-between gap-3"><div><Link className="font-semibold text-neutral-950" href={`/clientes/${cliente.id}`}>{cliente.nombre}</Link><p className="mt-1 text-xs text-neutral-500">Conversión {formatDate(cliente.fechaConversion)}</p></div><Link className="text-sm font-semibold text-emerald-800" href={`/clientes/${cliente.id}`}>Ver ficha</Link></div>
    <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className="text-neutral-500">Teléfono</dt><dd><PhoneContactActions telefono={cliente.telefono} /></dd></div><div><dt className="text-neutral-500">Localidad</dt><dd>{cliente.localidad || "-"}</dd></div><div><dt className="text-neutral-500">Importe total</dt><dd>{formatCurrency(totals.total)}</dd></div><div><dt className="text-neutral-500">Cobrado</dt><dd className="font-semibold text-emerald-800">{formatCurrency(totals.paid)}</dd></div><div><dt className="text-neutral-500">Pendiente</dt><dd className="font-semibold text-amber-800">{formatCurrency(totals.pending)}</dd></div></dl>
  </article>; })}</div>;
}

function ConversionButton({ cliente }: { cliente: Cliente }) {
  const quotes = cliente.presupuestos.map((quote) => ({ id: quote.id, numero: quote.numero, estado: quote.estado, importe: amount(quote.totalConIva) || amount(quote.importe), pagos: quote.pagosCuenta.reduce((sum, payment) => sum + amount(payment.importe), 0) }));
  const unassigned = cliente.pagosCuenta.filter((payment) => payment.presupuestoId === null).reduce((sum, payment) => sum + amount(payment.importe), 0);
  return <EntradaConversionDialog action={registrarEntradaYConvertirDesdeListado} clienteId={cliente.id} nombre={cliente.nombre} presupuestos={quotes} legacyTotal={amount(cliente.importeAceptado) || amount(cliente.presupuesto)} pagosSinPresupuesto={unassigned} countPresupuestos={quotes.length} />;
}

function ClientesCards({ clientes, vistaClientes }: { clientes: Cliente[]; vistaClientes: boolean }) {
  return (
    <div className="grid gap-4 lg:hidden">
      {clientes.map((cliente) => (
        <article
          key={cliente.id}
          className="rounded-md border border-neutral-300 bg-white p-4 shadow-sm"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <Link
                href={`/clientes/${cliente.id}`}
                className="text-lg font-semibold text-neutral-950 transition hover:text-emerald-800"
              >
                {cliente.nombre}
              </Link>
              <p className="mt-1 text-sm text-neutral-500">
                Alta: {formatDate(cliente.fechaAlta)}
              </p>
            </div>
            {vistaClientes && (<>
              <div className="flex flex-col items-start gap-2 sm:items-end">
                <EstadoBadge estado={cliente.estado} tipo="comercial" />
                <EstadoBadge
                  estado={displayEstadoProduccion(cliente)}
                  tipo="produccion"
                />
              </div>
            </>)}
          </div>
          <div className="mt-4">
            <ClienteDetails cliente={cliente} vistaClientes={vistaClientes} />
          </div>
          {!vistaClientes && cliente.clasificacion === "PRESUPUESTO" ? <ConversionButton cliente={cliente} /> : null}
          {cliente.observaciones ? (
            <p className="mt-4 border-t border-neutral-200 pt-4 text-sm text-neutral-700">
              {cliente.observaciones}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <Link
              href={`/clientes/${cliente.id}#editar-cliente`}
              className="inline-flex h-9 items-center justify-center rounded-md border border-neutral-300 px-3 text-sm font-semibold text-neutral-800 transition hover:bg-neutral-100"
            >
              Editar
            </Link>
            <DeleteClienteForm clienteId={cliente.id} />
          </div>
        </article>
      ))}
    </div>
  );
}

type ClientesPageProps = {
  searchParams: Promise<{
    q?: string | string[];
    clienteEliminado?: string | string[];
    nombre?: string | string[];
    telefono?: string | string[];
    email?: string | string[];
    origenContacto?: string | string[];
    observaciones?: string | string[];
    estadoComercial?: string | string[];
    estadoProduccion?: string | string[];
    vista?: string | string[];
    convertido?: string | string[];
  }>;
};

function searchParamString(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}

function clienteDefaultsFromParams(
  params: Awaited<ClientesPageProps["searchParams"]>,
): ClienteFormDefaults | undefined {
  const nombre = searchParamString(params.nombre)?.trim();
  const telefono = searchParamString(params.telefono)?.trim();
  const email = searchParamString(params.email)?.trim();
  const origenContacto = searchParamString(params.origenContacto)?.trim();
  const observaciones = searchParamString(params.observaciones)?.trim();

  if (!nombre && !telefono && !email && !observaciones) {
    return undefined;
  }

  return {
    nombre,
    telefono,
    email,
    origenContacto,
    observaciones,
  };
}

export default async function ClientesPage({ searchParams }: ClientesPageProps) {
  await connection();

  const params = await searchParams;
  const queryParam = searchParamString(params.q);
  const query = queryParam?.trim() ?? "";
  const estadoComercialParam = searchParamString(params.estadoComercial)?.trim();
  const estadoProduccionParam = searchParamString(params.estadoProduccion)?.trim();
  const estadoComercial = isEstadoComercial(estadoComercialParam)
    ? estadoComercialParam
    : null;
  const estadoProduccion = isEstadoProduccion(estadoProduccionParam)
    ? estadoProduccionParam
    : null;
  const vistaClientes = searchParamString(params.vista) === "clientes";
  const clienteDefaults = clienteDefaultsFromParams(params);
  const clientes = await getClientes(query, estadoComercial, estadoProduccion, vistaClientes);

  return (
    <main className="min-h-screen bg-neutral-100 px-5 py-6 text-neutral-950 sm:px-8">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <header className="flex flex-col gap-4 border-b border-neutral-300 pb-5 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-normal text-neutral-950">
              {vistaClientes ? "Clientes" : "Presupuestos"}
            </h1>
            <p className="mt-2 text-sm text-neutral-600">
              {clientes.length} {vistaClientes ? "clientes" : "solicitudes"} visibles ordenados por fecha de alta
            </p>
          </div>
          <Link
            href={vistaClientes ? "/clientes" : "/clientes?vista=clientes"}
            className="inline-flex h-10 items-center justify-center rounded-md border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-800 transition hover:bg-neutral-50"
          >
            {vistaClientes ? "Ver presupuestos" : "Ver clientes"}
          </Link>
        </header>

        {successFromParam(params.clienteEliminado) ? (
          <ClienteEliminadoMessage />
        ) : null}
        {vistaClientes && successFromParam(params.convertido) ? <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">Entrada registrada y cliente convertido correctamente.</p> : null}

        {!vistaClientes && <section className="rounded-md border border-neutral-300 bg-white p-5 shadow-sm">
          <div className="mb-5">
            <h2 className="text-lg font-semibold text-neutral-950">
              {vistaClientes ? "Nuevo cliente" : "Nueva solicitud de presupuesto"}
            </h2>
          </div>
          <ClienteForm
            action={vistaClientes ? createCliente : crearSolicitud.bind(null, clienteDefaults?.origenContacto ?? null, clienteDefaults?.observaciones ?? null)}
            defaults={clienteDefaults}
            submitLabel={vistaClientes ? "Crear cliente" : "Crear solicitud"}
            vistaClientes={vistaClientes}
          />
        </section>}

        <section className={vistaClientes ? "grid gap-4" : "grid gap-4"}>
          <div className={vistaClientes ? "grid gap-3" : "grid gap-3 md:grid-cols-[1fr_minmax(320px,520px)] md:items-end"}>
            {!vistaClientes && <h2 className="text-lg font-semibold text-neutral-950">Listado de presupuestos</h2>}
            {vistaClientes ? <form action="/clientes" className="flex gap-2"><input type="hidden" name="vista" value="clientes" /><input className={inputClass} name="q" type="search" defaultValue={query} placeholder="Buscar clientes" /><button className="rounded-md bg-neutral-950 px-4 text-sm font-semibold text-white">Buscar</button></form> : <SearchForm
              query={query}
              estadoComercial={estadoComercial}
              estadoProduccion={estadoProduccion}
              vistaClientes={vistaClientes}
            />}
          </div>
          {clientes.length > 0 ? (
            <>
              {vistaClientes ? <><CustomersTable clientes={clientes} /><CustomersCards clientes={clientes} /></> : <><ClientesTable clientes={clientes} vistaClientes={false} /><ClientesCards clientes={clientes} vistaClientes={false} /></>}
            </>
          ) : (
            <EmptyState
              hasFilters={Boolean(query || estadoComercial || estadoProduccion)}
              vistaClientes={vistaClientes}
            />
          )}
        </section>
      </div>
    </main>
  );
}
