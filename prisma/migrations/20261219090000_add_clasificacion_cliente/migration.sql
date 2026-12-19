CREATE TYPE "ClasificacionComercial" AS ENUM ('PRESUPUESTO', 'CLIENTE');
ALTER TYPE "ActividadClienteTipo" ADD VALUE 'CLIENTE_CONVERTIDO_DESDE_PRESUPUESTO';

ALTER TABLE "Cliente"
ADD COLUMN "clasificacion" "ClasificacionComercial" NOT NULL DEFAULT 'PRESUPUESTO',
ADD COLUMN "fechaConversion" TIMESTAMP(3);

CREATE INDEX "Cliente_clasificacion_idx" ON "Cliente"("clasificacion");
