import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { Prisma, ProductStatus } from '@prisma/client'
import { prisma } from '../../lib/db'
import { AppError } from '../../lib/errors'
import { pagination } from '../../lib/validation'

const catalogQuery = pagination.extend({
  status: z.enum([ProductStatus.AVAILABLE, ProductStatus.COMING_SOON]).optional(),
})

const publicProductFields = {
  id: true,
  title: true,
  description: true,
  askingPriceCRC: true,
  status: true,
  displaySpecs: true,
  publishedAt: true,
} satisfies Prisma.ProductSelect

function publishedProducts(status?: typeof ProductStatus.AVAILABLE | typeof ProductStatus.COMING_SOON): Prisma.ProductWhereInput {
  return {
    status: status ?? { in: [ProductStatus.AVAILABLE, ProductStatus.COMING_SOON] },
    publishedAt: { lte: new Date() },
  }
}

const publicSpecNames = new Set([
  'marca', 'modelo', 'procesador', 'cpu', 'ram', 'memoria', 'almacenamiento', 'ssd', 'disco',
  'pantalla', 'resolucion', 'graficos', 'gpu', 'sistema operativo', 'conectividad',
])

function publicSpecs(specs: Prisma.JsonValue): Record<string, string> | null {
  if (specs === null || typeof specs !== 'object' || Array.isArray(specs)) return null
  const entries = Object.entries(specs).filter((entry): entry is [string, string] => {
    const [name, value] = entry
    const normalizedName = name.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    return publicSpecNames.has(normalizedName) && typeof value === 'string' && value.length <= 160
  })
  return entries.length ? Object.fromEntries(entries) : null
}

const inquirySchema = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z.string().min(7).max(32),
  email: z.string().email().max(254).optional(),
  message: z.string().max(2000).optional(),
  productId: z.string().min(1).max(128).optional(),
})

export async function publicRoutes(app: FastifyInstance) {
  // GET /api/public/products
  app.get('/products', async (req) => {
    const query = catalogQuery.safeParse(req.query)
    if (!query.success) throw new AppError(400, 'Los filtros del catálogo no son válidos')
    const { page, limit, status } = query.data
    const skip = (page - 1) * limit
    const where = publishedProducts(status)

    const [total, products] = await Promise.all([
      prisma.product.count({
        where,
      }),
      prisma.product.findMany({
        where,
        orderBy: [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
        skip,
        take: limit,
        select: {
          ...publicProductFields,
          photos: { orderBy: { position: 'asc' }, take: 1, select: { url: true, position: true } },
        },
      }),
    ])

    return {
      data: products.map(product => ({ ...product, displaySpecs: publicSpecs(product.displaySpecs) })),
      meta: { total, page, limit, pages: Math.ceil(total / limit) },
    }
  })

  // GET /api/public/products/:id
  app.get<{ Params: { id: string } }>('/products/:id', async (req, reply) => {
    const product = await prisma.product.findFirst({
      where: { id: req.params.id, ...publishedProducts() },
      select: {
        ...publicProductFields,
        photos: { orderBy: { position: 'asc' }, select: { url: true, position: true } },
        device: {
          select: { brand: true, model: true, deviceType: true, processor: true, ram: true, storage: true },
        },
      },
    })
    if (!product) return reply.code(404).send({ error: 'Producto no encontrado' })
    return { ...product, displaySpecs: publicSpecs(product.displaySpecs) }
  })

  // POST /api/public/inquiries
  app.post('/inquiries', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req, reply) => {
    const body = inquirySchema.safeParse(req.body)
    if (!body.success) return reply.code(400).send({ error: body.error.flatten() })
    if (body.data.productId && !await prisma.product.findFirst({
      where: { id: body.data.productId, ...publishedProducts() }, select: { id: true },
    })) throw new AppError(404, 'Producto no disponible')

    const inquiry = await prisma.publicInquiry.create({
      data: {
        name: body.data.name,
        phone: body.data.phone,
        email: body.data.email,
        message: body.data.message,
        productId: body.data.productId,
      },
      select: { id: true },
    })
    return reply.code(201).send(inquiry)
  })
}
