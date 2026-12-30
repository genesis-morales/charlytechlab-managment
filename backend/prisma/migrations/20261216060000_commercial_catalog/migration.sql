-- CreateEnum
CREATE TYPE "CommercialKind" AS ENUM ('SERVICE', 'PACKAGE');

-- CreateEnum
CREATE TYPE "CommercialCategory" AS ENUM ('MAINTENANCE', 'SOFTWARE', 'HARDWARE', 'DIAGNOSIS');

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "commercialDraft" JSONB,
ADD COLUMN     "commercialSummary" JSONB;

-- AlterTable
ALTER TABLE "QuoteVersion" ADD COLUMN     "commercialAudit" JSONB;

-- AlterTable
ALTER TABLE "QuoteItem" ADD COLUMN     "commercial" JSONB,
ADD COLUMN     "finalTemplateId" TEXT,
ADD COLUMN     "initialTemplateId" TEXT;

-- AlterTable
ALTER TABLE "QuoteVersionService" ADD COLUMN     "commercial" JSONB,
ADD COLUMN     "finalTemplateId" TEXT,
ADD COLUMN     "initialTemplateId" TEXT;

-- CreateTable
CREATE TABLE "CommercialOffering" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" "CommercialKind" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "CommercialOffering_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommercialRevision" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "category" "CommercialCategory",
    "priceCRC" DECIMAL(12,2) NOT NULL,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommercialRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommercialPackageMember" (
    "revisionId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "CommercialPackageMember_pkey" PRIMARY KEY ("revisionId","serviceId")
);

-- CreateIndex
CREATE UNIQUE INDEX "CommercialOffering_code_key" ON "CommercialOffering"("code");

-- CreateIndex
CREATE UNIQUE INDEX "CommercialRevision_offeringId_version_key" ON "CommercialRevision"("offeringId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "CommercialPackageMember_revisionId_position_key" ON "CommercialPackageMember"("revisionId", "position");

-- AddForeignKey
ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_initialTemplateId_fkey" FOREIGN KEY ("initialTemplateId") REFERENCES "QualityTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_finalTemplateId_fkey" FOREIGN KEY ("finalTemplateId") REFERENCES "QualityTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteVersionService" ADD CONSTRAINT "QuoteVersionService_initialTemplateId_fkey" FOREIGN KEY ("initialTemplateId") REFERENCES "QualityTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteVersionService" ADD CONSTRAINT "QuoteVersionService_finalTemplateId_fkey" FOREIGN KEY ("finalTemplateId") REFERENCES "QualityTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercialRevision" ADD CONSTRAINT "CommercialRevision_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "CommercialOffering"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercialPackageMember" ADD CONSTRAINT "CommercialPackageMember_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "CommercialRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercialPackageMember" ADD CONSTRAINT "CommercialPackageMember_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "CommercialOffering"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CommercialRevision" ADD COLUMN "sealedAt" TIMESTAMP(3);

ALTER TABLE "CommercialRevision" ADD CONSTRAINT "CommercialRevision_values_check"
  CHECK ("version" > 0 AND "priceCRC" >= 0);

CREATE FUNCTION "protect_commercial_revision"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."sealedAt" IS NULL AND NEW."sealedAt" IS NOT NULL AND
    to_jsonb(OLD) - 'sealedAt' = to_jsonb(NEW) - 'sealedAt' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Commercial revisions cannot be modified' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "CommercialRevision_protect" BEFORE UPDATE OR DELETE ON "CommercialRevision"
  FOR EACH ROW EXECUTE FUNCTION "protect_commercial_revision"();

CREATE FUNCTION "protect_commercial_member"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND EXISTS (
    SELECT 1 FROM "CommercialRevision" r JOIN "CommercialOffering" o ON o.id = r."offeringId"
    JOIN "CommercialOffering" s ON s.id = NEW."serviceId"
    WHERE r.id = NEW."revisionId" AND r."sealedAt" IS NULL AND o.kind = 'PACKAGE' AND s.kind = 'SERVICE'
  ) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Package membership requires an open package revision' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "CommercialPackageMember_protect" BEFORE INSERT OR UPDATE OR DELETE ON "CommercialPackageMember"
  FOR EACH ROW EXECUTE FUNCTION "protect_commercial_member"();

WITH tariff(code, name, category, price, minimum, maximum, activity, description, inclusions, exclusions) AS (VALUES
  ('mantenimiento','Mantenimiento preventivo convencional','MAINTENANCE',20000,1,2,'mantenimiento','Mantenimiento de laptop o escritorio convencional','Desarme, limpieza interna y pasta térmica.','Pads y materiales especiales por separado.'),
  ('mantenimiento-gaming','Mantenimiento preventivo gaming','MAINTENANCE',30000,2,3,'mantenimiento','Mantenimiento de laptop o escritorio gaming','Desarme, limpieza interna y pasta térmica.','Pads y materiales especiales por separado.'),
  ('optimizacion','Optimización del sistema','SOFTWARE',12000,1,2,'optimizacion','Optimización del sistema operativo',NULL,NULL),
  ('formateo-windows','Formateo e instalación de Windows','SOFTWARE',18000,1,2,'windows-actualizaciones','Formateo e instalación del sistema','Controladores, actualizaciones, configuración inicial, navegador y lector PDF gratuitos.','Licencia legítima, Office y respaldo por separado.'),
  ('office','Instalación y activación de Office','SOFTWARE',8000,NULL,NULL,'office','Instalación y activación con licencia válida',NULL,'Licencia legítima por separado.'),
  ('windows-activacion-actualizaciones','Activación de Windows y actualizaciones rutinarias','SOFTWARE',5000,NULL,NULL,'windows-actualizaciones','Activación y actualizaciones como servicio conjunto',NULL,'Licencia legítima por separado.'),
  ('programa','Instalación de programa individual','SOFTWARE',5000,1,1,'programa','Instalación de un programa',NULL,'Licencia legítima por separado si corresponde.'),
  ('malware','Eliminación estándar de malware','SOFTWARE',15000,NULL,NULL,'malware','Eliminación estándar de malware',NULL,NULL),
  ('respaldo','Respaldo de información hasta 50 GB','SOFTWARE',10000,NULL,NULL,'respaldo','Respaldo de información hasta 50 GB',NULL,NULL),
  ('clonacion','Clonación estándar de almacenamiento','SOFTWARE',15000,NULL,NULL,'clonacion','Clonación estándar de almacenamiento',NULL,NULL),
  ('ram','Instalación o cambio de RAM','HARDWARE',8000,1,1,'ram','Mano de obra de instalación o cambio de RAM',NULL,NULL),
  ('ssd','Instalación o cambio de SSD','HARDWARE',10000,1,1,'ssd','Mano de obra de instalación o cambio de SSD',NULL,'Sistema operativo y clonación por separado.'),
  ('bateria-externa','Cambio de batería externa','HARDWARE',5000,1,1,'bateria','Mano de obra de cambio de batería externa',NULL,NULL),
  ('bateria-interna','Cambio de batería interna','HARDWARE',10000,1,1,'bateria','Mano de obra de cambio de batería interna',NULL,NULL),
  ('ventilador','Cambio de ventilador','HARDWARE',15000,NULL,NULL,'ventilador','Mano de obra de cambio de ventilador',NULL,NULL),
  ('pantalla','Cambio de pantalla','HARDWARE',20000,1,2,'pantalla','Mano de obra de cambio de pantalla',NULL,NULL),
  ('teclado-modular','Cambio de teclado modular','HARDWARE',15000,1,2,'teclado','Mano de obra de cambio de teclado modular',NULL,NULL),
  ('teclado-remachado','Cambio de teclado remachado','HARDWARE',30000,2,4,'teclado','Mano de obra de cambio de teclado remachado',NULL,NULL),
  ('wifi','Cambio de tarjeta Wi-Fi','HARDWARE',10000,NULL,NULL,'wifi','Mano de obra de cambio de tarjeta Wi-Fi',NULL,NULL),
  ('altavoces','Cambio de altavoces internos','HARDWARE',15000,NULL,NULL,'altavoces','Mano de obra de cambio de altavoces internos',NULL,NULL),
  ('diagnostico','Diagnóstico técnico básico','DIAGNOSIS',8000,1,2,'diagnostico','Diagnóstico independiente. Consulta inicial por WhatsApp gratuita.',NULL,'Diagnóstico avanzado fuera del alcance comercial.')
), offerings AS (
  INSERT INTO "CommercialOffering" (id, code, kind) SELECT code, code, 'SERVICE' FROM tariff RETURNING id
)
INSERT INTO "CommercialRevision" (id, "offeringId", version, name, category, "priceCRC", details, "sealedAt")
SELECT t.code || '-1', t.code, 1, t.name, t.category::"CommercialCategory", t.price,
  jsonb_strip_nulls(jsonb_build_object('description', t.description, 'activity', t.activity, 'minDays', t.minimum, 'maxDays', t.maximum,
    'inclusions', t.inclusions, 'exclusions', concat_ws(' ', t.exclusions,
      CASE WHEN t.category = 'HARDWARE' THEN 'Repuestos y transporte por separado.' END),
    'warrantyPolicy', CASE WHEN t.category IN ('MAINTENANCE','HARDWARE') THEN 'HARDWARE_MAINTENANCE' WHEN t.category = 'SOFTWARE' THEN 'SOFTWARE_AFFINE' END)), CURRENT_TIMESTAMP
FROM tariff t JOIN offerings o ON o.id = t.code;

WITH packages(code, name, price) AS (VALUES ('esencial','Charly Esencial',27000), ('renueva','Charly Renueva',37000),
  ('potencia','Charly Potencia',30000), ('integral','Charly Integral',49000)), offerings AS (
  INSERT INTO "CommercialOffering" (id, code, kind) SELECT code, code, 'PACKAGE' FROM packages RETURNING id
)
INSERT INTO "CommercialRevision" (id, "offeringId", version, name, "priceCRC", details)
SELECT p.code || '-1', p.code, 1, p.name, p.price,
  jsonb_build_object('description', 'Paquete de servicios convencionales', 'minDays', 2, 'maxDays', 4,
    'exclusions', 'Repuestos, licencias, transporte y respaldos por separado.' ||
      CASE WHEN p.code = 'potencia' THEN ' No incluye instalación del sistema operativo ni clonación.' ELSE '' END)
FROM packages p JOIN offerings o ON o.id = p.code;

INSERT INTO "CommercialPackageMember" ("revisionId", "serviceId", position) VALUES
('esencial-1','mantenimiento',1),('esencial-1','optimizacion',2),
('renueva-1','mantenimiento',1),('renueva-1','formateo-windows',2),('renueva-1','office',3),
('potencia-1','mantenimiento',1),('potencia-1','ssd',2),('potencia-1','ram',3),
('integral-1','mantenimiento',1),('integral-1','ssd',2),('integral-1','ram',3),('integral-1','formateo-windows',4),('integral-1','office',5);

UPDATE "CommercialRevision" SET "sealedAt" = CURRENT_TIMESTAMP WHERE "sealedAt" IS NULL;
