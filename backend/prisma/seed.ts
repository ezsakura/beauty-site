import { Prisma, PrismaClient } from '@prisma/client'
import { getDefaultLandingSections, getDefaultLandingSettings } from '../src/landing.js'

const prisma = new PrismaClient()

try {
  const domain = process.env.SITE_DOMAIN?.trim() || 'localhost'
  await prisma.site.upsert({
    where: { id: 'localhost' },
    create: { id: 'localhost', domain, templateName: process.env.SITE_TEMPLATE === 'brows' ? 'brows' : 'manicure', themeConfig: { primaryColor: '#c47d69', font: 'Inter' }, nicheSettings: { specialistTitle: 'Мастер', retentionDays: 21, slotStepMinutes: 30, currency: '₽', addressInfo: '' } },
    update: { domain },
  })
  if (await prisma.manicureService.count() === 0) {
    await prisma.manicureService.createMany({ data: [
      { title: 'Маникюр без покрытия', description: 'Комбинированный маникюр и уход за ногтями.', price: 1800, sortOrder: 1 },
      { title: 'Маникюр с покрытием', description: 'Маникюр, выравнивание и однотонное покрытие.', price: 2800, sortOrder: 2 },
      { title: 'Снятие и новое покрытие', description: 'Бережное снятие, маникюр и новое покрытие.', price: 3200, sortOrder: 3 },
    ] })
  }
  if (await prisma.service.count() === 0) {
    await prisma.service.createMany({ data: [
      { siteId: 'localhost', title: 'Маникюр без покрытия', description: 'Комбинированный маникюр и уход за ногтями.', price: 1800, durationMinutes: 60, sortOrder: 1 },
      { siteId: 'localhost', title: 'Маникюр с покрытием', description: 'Маникюр, выравнивание и однотонное покрытие.', price: 2800, durationMinutes: 120, sortOrder: 2 },
      { siteId: 'localhost', title: 'Снятие', price: 300, durationMinutes: 20, isAddon: true, sortOrder: 3 },
      { siteId: 'localhost', title: 'Ремонт ногтя', price: 200, durationMinutes: 15, isAddon: true, sortOrder: 4 },
    ] })
  }
  if (await prisma.workingHour.count() === 0) {
    await prisma.workingHour.createMany({ data: Array.from({ length: 7 }, (_, weekday) => ({ siteId: 'localhost', weekday, openTime: '10:00', closeTime: '20:00', enabled: weekday !== 0 })) })
  }
  if (!await prisma.landingPage.findUnique({ where: { siteId: 'localhost' } })) {
    const settings = getDefaultLandingSettings()
    await prisma.landingPage.create({
      data: {
        id: 'localhost-main',
        siteId: 'localhost',
        settings: settings as Prisma.InputJsonValue,
        sections: getDefaultLandingSections() as Prisma.InputJsonValue,
      },
    })
    await prisma.site.update({ where: { id: 'localhost' }, data: { templateName: settings.templateId } })
  }
  console.log('Demo content is ready')
} finally {
  await prisma.$disconnect()
}
