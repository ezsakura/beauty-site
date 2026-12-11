import { AsyncLocalStorage } from 'node:async_hooks'
import { PrismaClient } from '@prisma/client'

export const tenantContext = new AsyncLocalStorage<string | undefined>()
const globalForPrisma = globalThis as typeof globalThis & { __beautyPrismaBase?: PrismaClient }
const base = globalForPrisma.__beautyPrismaBase ?? new PrismaClient()
if (!globalForPrisma.__beautyPrismaBase) globalForPrisma.__beautyPrismaBase = base
const tenantModels = new Set(['Lead', 'Project', 'NewsPost', 'Review', 'TelegramReviewState', 'WorkType', 'ManicureService', 'Service', 'Client', 'WorkingHour', 'BlockedSlot', 'BlockedContact', 'LandingPage', 'AdminAccount', 'Expense'])
export const prisma = base.$extends({
  query: { $allModels: { async $allOperations({ model, operation, args, query }) {
    const siteId = tenantContext.getStore()
    if (!siteId || !model || !tenantModels.has(model)) return query(args)
    const scoped = args as Record<string, any>
    if (operation === 'create') scoped.data = { ...scoped.data, siteId }
    else if (operation === 'createMany') scoped.data = Array.isArray(scoped.data) ? scoped.data.map((row: any) => ({ ...row, siteId })) : { ...scoped.data, siteId }
    else {
      const currentAnd = scoped.where?.AND
      scoped.where = { ...scoped.where, AND: [...(Array.isArray(currentAnd) ? currentAnd : currentAnd ? [currentAnd] : []), { siteId }] }
      if (operation === 'upsert') scoped.create = { ...scoped.create, siteId }
    }
    return query(scoped)
  } } },
})
