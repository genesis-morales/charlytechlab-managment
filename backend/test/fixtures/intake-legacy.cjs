module.exports = `
INSERT INTO "Customer" ("id", "name", "phone", "updatedAt")
VALUES ('intake-legacy-customer', 'Cliente sintético de migración', '00000000', '2026-11-18 10:00:00');

INSERT INTO "Device" ("id", "ownerType", "customerId", "deviceType", "brand", "model", "serialNumber",
                      "physicalCondition", "accessories", "updatedAt")
VALUES ('intake-legacy-device', 'CUSTOMER', 'intake-legacy-customer', 'Laptop', 'Marca sintética', 'Modelo anterior',
        'INTAKE-LEGACY-SERIAL', 'Condición anterior', 'Accesorios anteriores', '2026-11-18 10:00:00');

INSERT INTO "WorkOrder" ("id", "number", "customerId", "updatedAt")
VALUES ('intake-legacy-order', 'OT-MIGRACION-SINTETICA', 'intake-legacy-customer', '2026-11-18 10:00:00');

INSERT INTO "WorkOrderDevice" ("id", "workOrderId", "deviceId", "status", "problem", "updatedAt")
VALUES ('intake-legacy-unit', 'intake-legacy-order', 'intake-legacy-device',
        'DELIVERED', 'Problema anterior', '2026-11-18 10:00:00');

INSERT INTO "WorkOrderStatusHistory" ("id", "workOrderDeviceId", "fromStatus", "toStatus", "createdAt")
VALUES ('intake-legacy-delivery', 'intake-legacy-unit', 'READY_FOR_DELIVERY', 'DELIVERED', '2026-11-18 10:00:00');

INSERT INTO "Quote" ("id", "number", "workOrderId", "customerId", "status", "total", "updatedAt")
VALUES ('quote-legacy-fixture', 'COT-LEGADO-SINTETICA', 'intake-legacy-order', 'intake-legacy-customer',
        'APPROVED', 432.10, '2026-11-18 10:00:00');
INSERT INTO "QuoteVersion" ("id", "quoteId", "version", "snapshot")
VALUES ('quote-legacy-version-a', 'quote-legacy-fixture', 1, '{"historical":"a"}'),
       ('quote-legacy-version-b', 'quote-legacy-fixture', 1, '{"historical":"b"}');
`
