import { z } from 'zod'

export const landingSettingsSchema = z.object({
  templateId: z.enum(['manicure', 'brows']).default('manicure'),
  brandName: z.string().trim().min(2).max(80),
  tagline: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(150),
  phone: z.string().trim().min(7).max(32),
  telegramUrl: z.string().trim().url().max(200).refine((value) => {
    const url = new URL(value)
    return url.protocol === 'https:' && ['t.me', 'telegram.me'].includes(url.hostname)
  }, 'Укажите ссылку на Telegram'),
  years: z.number().int().min(0).max(100),
  projectsCompleted: z.number().int().min(0).max(100000),
  metaTitle: z.string().trim().min(2).max(120),
  metaDescription: z.string().trim().min(10).max(320),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  forestColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
}).strict()

export const landingSectionSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  type: z.enum(['hero', 'services', 'calculator', 'projects', 'news', 'about', 'contact', 'custom']),
  enabled: z.boolean(),
  eyebrow: z.string().max(120),
  title: z.string().trim().min(1).max(180),
  subtitle: z.string().max(240),
  body: z.string().max(4000),
  imageUrl: z.string().max(1000),
  ctaLabel: z.string().max(100),
  secondaryLabel: z.string().max(100),
  items: z.array(z.object({ title: z.string().max(120), text: z.string().max(600), imageUrl: z.string().max(1000).optional() }).strict()).max(12),
}).strict()

export const landingPageSchema = z.object({
  settings: landingSettingsSchema,
  sections: z.array(landingSectionSchema).min(1).max(20),
  projectImages: z.array(z.object({ id: z.string().min(1).max(64), title: z.string().max(150), imageUrl: z.string().max(1000) }).strict()).max(200).default([]),
  newsImages: z.array(z.object({ id: z.string().min(1).max(64), title: z.string().max(150), imageUrl: z.string().max(1000) }).strict()).max(200).default([]),
}).strict().superRefine(({ sections }, context) => {
  const ids = new Set<string>()
  for (const section of sections) {
    if (ids.has(section.id)) {
      context.addIssue({ code: 'custom', message: `Повторяется ID блока: ${section.id}`, path: ['sections'] })
      return
    }
    ids.add(section.id)
  }
})

export type LandingSettings = z.infer<typeof landingSettingsSchema>
export type LandingSection = z.infer<typeof landingSectionSchema>

export type LandingTemplateId = LandingSettings['templateId']

export function getConfiguredTemplate(): LandingTemplateId {
  const templateId = process.env.SITE_TEMPLATE
  return templateId === 'brows' ? 'brows' : 'manicure'
}

export function getDefaultLandingSettings(templateId: LandingTemplateId = getConfiguredTemplate()): LandingSettings {
  if (templateId === 'manicure') return {
    templateId, brandName: 'Анна Белова', tagline: 'Мастер маникюра · Москва', city: 'Москва, Большая Пироговская улица', phone: '+7 (900) 000-00-00', telegramUrl: 'https://t.me/', years: 6, projectsCompleted: 0,
    metaTitle: 'Анна Белова — мастер маникюра в Москве', metaDescription: 'Маникюр за 1,5 часа. Бережный уход, чистая работа и стойкое покрытие в уютной студии в Москве.', accentColor: '#c66b72', forestColor: '#47333b',
  }
  if (templateId === 'brows') return {
    templateId, brandName: 'Студия взгляда', tagline: 'Ресницы и брови · Москва', city: 'Москва', phone: '+7 (900) 000-00-00', telegramUrl: 'https://t.me/', years: 5, projectsCompleted: 0,
    metaTitle: 'Студия взгляда — ресницы и брови', metaDescription: 'Наращивание ресниц, оформление и окрашивание бровей. Индивидуальный подбор формы и материалов.', accentColor: '#71816b', forestColor: '#333b32',
  }
  return {
    templateId: 'manicure', brandName: 'Анна Белова', tagline: 'Мастер маникюра · Москва',
    city: 'Москва, Большая Пироговская улица', phone: '+7 (900) 000-00-00', telegramUrl: 'https://t.me/', years: 6, projectsCompleted: 0,
    metaTitle: 'Анна Белова — мастер маникюра в Москве', metaDescription: 'Маникюр за 1,5 часа. Бережный уход, чистая работа и стойкое покрытие в уютной студии в Москве.', accentColor: '#c66b72', forestColor: '#47333b',
  }
}

export function getDefaultLandingSections(templateId: LandingTemplateId = getConfiguredTemplate()): LandingSection[] {
  if (templateId === 'manicure' || templateId === 'brows') {
    const sections = structuredClone(manicureLandingSections)
    if (templateId === 'brows') {
      const hero = sections.find((section) => section.id === 'hero')!
      hero.eyebrow = 'РЕСНИЦЫ И БРОВИ · БЕЗОПАСНО И ЕСТЕСТВЕННО'
      hero.title = 'Взгляд, который'
      hero.subtitle = 'подходит именно вам'
      hero.body = 'Наращивание ресниц и оформление бровей с индивидуальным подбором формы, длины и бережных материалов.'
      hero.imageUrl = 'https://images.unsplash.com/photo-1531123897727-8f129e1688ce?auto=format&fit=crop&w=1800&q=88'
      const serviceSection = sections.find((section) => section.id === 'services')!
      serviceSection.eyebrow = 'РЕСНИЦЫ И БРОВИ · ПОДБОР ПОД ВАШИ ЧЕРТЫ'
      serviceSection.title = 'Выберите услугу'
      serviceSection.subtitle = 'об остальном позабочусь я'
      serviceSection.body = 'До процедуры обсудим желаемый эффект, материалы и чувствительность кожи.'
      serviceSection.items = [
        { title: 'Наращивание ресниц', text: 'Подбор изгиба, длины и объёма для естественного или выразительного эффекта.' },
        { title: 'Ламинирование ресниц', text: 'Аккуратный изгиб и окрашивание по желанию.' },
        { title: 'Архитектура бровей', text: 'Коррекция формы с учётом черт лица.' },
        { title: 'Окрашивание бровей', text: 'Подбор оттенка и формы перед процедурой.' },
      ]
      const about = sections.find((section) => section.id === 'about')!
      about.title = 'Бережный подход'
      about.subtitle = 'и внимание к деталям'
      about.body = 'Перед визитом уточню ваши пожелания и чувствительность к компонентам. Составы и инструменты подготавливаются по инструкции производителя.'
      about.imageUrl = 'https://images.unsplash.com/photo-1488426862026-3ee34a7d66df?auto=format&fit=crop&w=1000&q=85'
      const offer = sections.find((section) => section.id === 'manicure-offer')!
      offer.title = 'Первая консультация перед визитом'
      offer.subtitle = 'обсудим форму и материалы'
      offer.body = 'Расскажите, какого результата ждёте и есть ли чувствительность к косметическим составам.'
      offer.ctaLabel = 'Обсудить визит'
      const contact = sections.find((section) => section.id === 'contact')!
      contact.eyebrow = 'РЕСНИЦЫ И БРОВИ · ОНЛАЙН-ЗАПИСЬ'
      contact.title = 'Подберём процедуру'
      contact.subtitle = 'и удобное время'
      contact.body = 'Оставьте контакты и пожелания. Я отвечу, чтобы уточнить детали перед записью.'
      contact.ctaLabel = 'Записаться в студию'
      const gallery = sections.find((section) => section.id === 'manicure-gallery')!
      gallery.title = 'До и после'
      gallery.subtitle = 'деликатное преображение'
      gallery.eyebrow = 'РЕАЛЬНЫЕ РЕЗУЛЬТАТЫ'
      gallery.body = 'Здесь мастер покажет собственные фото до и после процедур.'
      gallery.items = [
        { title: 'Мягкий объём', text: 'Наращивание с естественным эффектом.', imageUrl: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=900&q=85' },
        { title: 'Выразительный изгиб', text: 'Ламинирование ресниц.', imageUrl: 'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?auto=format&fit=crop&w=900&q=85' },
        { title: 'Форма бровей', text: 'Коррекция и окрашивание.', imageUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=900&q=85' },
        { title: 'Индивидуальный подбор', text: 'Форма и оттенок для ваших черт.', imageUrl: 'https://images.unsplash.com/photo-1508214751196-bcfd4ca60f91?auto=format&fit=crop&w=900&q=85' },
      ]
      const hygiene = sections.find((section) => section.id === 'manicure-hygiene')!
      hygiene.title = 'Материалы и безопасность'
      hygiene.subtitle = 'в каждом визите'
      hygiene.eyebrow = 'БЕРЕЖНЫЙ ПОДХОД'
      const benefits = sections.find((section) => section.id === 'manicure-benefits')!
      benefits.title = 'Форма, длина и изгиб'
      benefits.subtitle = 'под ваши черты'
      benefits.items = [
        { title: 'Индивидуальная форма', text: 'Подбор эффекта и изгиба перед процедурой.' },
        { title: 'Составы по инструкции', text: 'Материалы используются с соблюдением рекомендаций производителя.' },
        { title: 'Внимание к чувствительности', text: 'Обсудим возможные реакции и ваши пожелания заранее.' },
      ]
      hygiene.body = 'Рабочее место готовится к каждому визиту. Инструменты проходят обработку, а составы хранятся и применяются по инструкции производителя.'
      hygiene.items = [
        { title: 'Обработка инструментов', text: 'Инструменты очищаются и подготавливаются к процедуре.' },
        { title: 'Одноразовые расходники', text: 'Расходные материалы используются индивидуально.' },
        { title: 'Составы по инструкции', text: 'Сроки годности и условия хранения соблюдаются.' },
        { title: 'Сначала консультация', text: 'Уточняю чувствительность и пожелания до начала процедуры.' },
      ]
    }
    return sections
  }

  return structuredClone(manicureLandingSections)
}

const manicureLandingSections: LandingSection[] = [
  { id: 'hero', type: 'hero', enabled: true, eyebrow: 'МАНИКЮР · МОСКВА', title: 'Идеальные ногти —', subtitle: 'моя работа', body: 'Маникюр за 1,5 часа без сколов до 4 недель.\nЗапишись тут 👇 и получи скидку ♥', imageUrl: 'https://images.unsplash.com/photo-1632345031435-8727f6897d53?auto=format&fit=crop&w=1800&q=88', ctaLabel: 'Записаться со скидкой', secondaryLabel: 'Посмотреть работы', items: [] },
  { id: 'manicure-benefits', type: 'custom', enabled: true, eyebrow: 'СПОКОЙНО ЗА РЕЗУЛЬТАТ', title: 'Точность в деталях', subtitle: 'и забота о руках', body: '', imageUrl: '', ctaLabel: '', secondaryLabel: '', items: [{ title: 'До 4 недель', text: 'Стойкое покрытие и аккуратный вид без сколов.' }, { title: '1,5 часа', text: 'Понятное время записи без спешки и конвейера.' }, { title: 'Опыт и техника', text: 'Подбираю форму и покрытие под ваши руки.' }] },
  { id: 'services', type: 'services', enabled: true, eyebrow: 'ПРАЙС · ПОДБЕРЁМ ВАШ ФОРМАТ', title: 'Что я предлагаю', subtitle: 'уход с вниманием к деталям', body: 'Выберите услугу, а сложность и дизайн обсудим до начала работы.', imageUrl: '', ctaLabel: 'Получить консультацию', secondaryLabel: '', items: [{ title: 'Маникюр', text: 'Комбинированный маникюр и гель-лак · от 2 500 ₽' }, { title: 'Педикюр', text: 'Уход за стопами и покрытие · от 3 500 ₽' }, { title: 'Наращивание', text: 'Моделирование длины и формы · от 4 500 ₽' }, { title: 'Укрепление', text: 'Дополнительная прочность натуральных ногтей · от 500 ₽' }, { title: 'Дизайн ногтей', text: 'Акцентные детали и рисунок · от 150 ₽ за ноготь' }, { title: 'Снятие покрытия', text: 'Бережное снятие материала · от 500 ₽' }] },
  { id: 'about', type: 'about', enabled: true, eyebrow: 'ДАВАЙТЕ ЗНАКОМИТЬСЯ', title: 'Меня зовут Анна', subtitle: 'я мастер маникюра', body: 'Помогаю подобрать форму и оттенок, бережно работаю с натуральными ногтями и создаю аккуратное покрытие, которое радует каждый день.', imageUrl: 'https://images.unsplash.com/photo-1572743686183-729b40b9230e?auto=format&fit=crop&w=1000&q=85', ctaLabel: 'Записаться на знакомство', secondaryLabel: '', items: [] },
  { id: 'manicure-reviews', type: 'custom', enabled: true, eyebrow: 'ВАШИ ВПЕЧАТЛЕНИЯ', title: 'Отзывы после визита', subtitle: 'следующий может быть вашим', body: 'После визита вы сможете поделиться впечатлением. Так новым гостям будет проще выбрать мастера.', imageUrl: 'https://images.unsplash.com/photo-1641814250010-9887d86eedfd?auto=format&fit=crop&w=900&q=85', ctaLabel: 'Записаться и оставить отзыв', secondaryLabel: '', items: [{ title: 'Расскажите о визите', text: 'Ваш отзыв появится здесь после публикации.' }] },
  { id: 'manicure-gallery', type: 'custom', enabled: true, eyebrow: 'ПАЛИТРА ФОРМ И ОТТЕНКОВ', title: 'Мои работы', subtitle: 'идеи для вашего следующего маникюра', body: 'Выберите настроение — от спокойного нюда до яркого акцента.', imageUrl: '', ctaLabel: 'Обсудить свой дизайн', secondaryLabel: '', items: [{ title: 'Розовый акцент', text: 'Нежная палитра на каждый день.', imageUrl: 'https://images.unsplash.com/photo-1697771662409-e670b8aa2bdb?auto=format&fit=crop&w=900&q=85' }, { title: 'Чистая классика', text: 'Аккуратная форма и глубокий цвет.', imageUrl: 'https://images.unsplash.com/photo-1571290274554-6a2eaa771e5f?auto=format&fit=crop&w=900&q=85' }, { title: 'Глянец и детали', text: 'Лаконичный дизайн с сиянием.', imageUrl: 'https://images.unsplash.com/photo-1604654894610-df63bc536371?auto=format&fit=crop&w=900&q=85' }, { title: 'Нюд и золото', text: 'Тёплый оттенок и деликатный декор.', imageUrl: 'https://images.unsplash.com/photo-1610992015732-2449b76344bc?auto=format&fit=crop&w=900&q=85' }] },
  { id: 'manicure-offer', type: 'custom', enabled: true, eyebrow: 'ПРИЯТНОЕ ЗНАКОМСТВО', title: 'Скидка 15% на первое посещение', subtitle: 'для новых гостей', body: 'Запишитесь сейчас и воспользуйтесь предложением при первом визите.', imageUrl: '', ctaLabel: 'Получить скидку', secondaryLabel: '', items: [] },
  { id: 'manicure-hygiene', type: 'custom', enabled: true, eyebrow: 'ЧИСТОТА — ЧАСТЬ РЕЗУЛЬТАТА', title: 'Гигиена и стерильность', subtitle: 'бережно на каждом этапе', body: 'Рабочее место готовится к каждому гостю. Инструменты проходят обработку и хранятся в закрытых крафт-пакетах.', imageUrl: '', ctaLabel: '', secondaryLabel: '', items: [{ title: 'Дезинфекция', text: 'Инструменты проходят обязательную обработку.' }, { title: 'Стерилизация', text: 'Рабочий комплект хранится запечатанным.' }, { title: 'Одноразовые расходники', text: 'Пилки и салфетки — индивидуально для каждого визита.' }, { title: 'Чистое место', text: 'Поверхности и лампа обрабатываются между записями.' }] },
  { id: 'contact', type: 'contact', enabled: true, eyebrow: 'ЗАПИСЬ · МОСКВА', title: 'Ваше время для себя', subtitle: 'начинается здесь', body: 'Оставьте контакты и пожелания — я свяжусь с вами, чтобы подобрать удобное время.', imageUrl: '', ctaLabel: 'Записаться на маникюр', secondaryLabel: '', items: [] },
]
