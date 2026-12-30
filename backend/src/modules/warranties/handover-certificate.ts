import type { Prisma } from '@prisma/client'
import { AppError } from '../../lib/errors'
import { issueCertificateRecord } from './certificate.service'
import { policyLabels } from './service-policy'

export type CustodySnapshot = {
  orderNumber: string; customerId: string; customerName: string; title: string; deviceType: string; serialNumber: string | null
  condition: string; accessories: string[]
}

export async function issueHandoverCertificate(db: Prisma.TransactionClient, handoverId: string, actor: string) {
  const warranty = await db.warranty.findFirst({
    where: { handoverId, isActive: true, handover: { sealedAt: { not: null } } },
    include: { handover: true, coverages: { orderBy: { quoteVersionServiceId: 'asc' }, include: {
      performedService: { include: { service: { select: { description: true, commercial: true } } } },
    } } },
  })
  const handover = warranty?.handover
  if (!handover || !warranty || !warranty.coverages.length || handover.coverageReviewRequired) {
    throw new AppError(422, 'El cierre carece de coberturas aprobadas para emitir el certificado')
  }
  const custody = handover.custodySnapshot as CustodySnapshot
  return issueCertificateRecord(db, warranty.id, actor, {
    schemaVersion: 2, kind: 'repair', customer: { id: custody.customerId, name: custody.customerName },
    operation: { reference: custody.orderNumber, date: handover.handedOverAt.toISOString() },
    device: { title: custody.title, type: custody.deviceType, serialNumber: custody.serialNumber,
      serialNotApplicable: !custody.serialNumber, description: 'Servicios realizados registrados en este cierre' },
    startsAt: warranty.startsAt.toISOString(), expiresAt: warranty.expiresAt.toISOString(),
    conditions: 'Cubre el trabajo realizado y los daños atribuibles a la intervención del taller.',
    coverage: 'Coberturas por servicio realizado',
    paymentReference: handover.id, paymentId: null,
    handover: { kind: handover.kind, recipient: handover.recipientRef, condition: custody.condition,
      accessories: custody.accessories, reason: handover.returnReason ?? undefined },
    coverages: warranty.coverages.map(row => {
      const service = row.performedService.service
      const details = service.commercial as { warrantyConditions?: string } | null
      return { service: service.description, policy: policyLabels[row.policy], startsAt: row.startsAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(), conditions: details?.warrantyConditions }
    }),
  })
}
