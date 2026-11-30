import { z } from 'zod'

export const landingSettingsSchema = z.object({
  templateId: z.enum(['construction', 'cafe', 'atelier', 'manicure']).default('construction'),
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
  return templateId === 'cafe' || templateId === 'atelier' || templateId === 'manicure' ? templateId : 'construction'
}

export function getDefaultLandingSettings(templateId: LandingTemplateId = getConfiguredTemplate()): LandingSettings {
  if (templateId === 'cafe') return {
    templateId, brandName: 'Тёплый круг', tagline: 'Кофе, выпечка и немного времени для себя', city: 'Москва, Хлебный переулок, 8', phone: '+7 (495) 120-45-60', telegramUrl: 'https://t.me/', years: 4, projectsCompleted: 0,
    metaTitle: 'Тёплый круг — кофейня у дома', metaDescription: 'Авторский кофе, свежая выпечка и уютные завтраки каждый день.', accentColor: '#b56f45', forestColor: '#382a25',
  }
  if (templateId === 'atelier') return {
    templateId, brandName: 'Линия света', tagline: 'Интерьеры для жизни, а не для витрины', city: 'Санкт-Петербург', phone: '+7 (812) 309-18-42', telegramUrl: 'https://t.me/', years: 8, projectsCompleted: 42,
    metaTitle: 'Линия света — интерьерное бюро', metaDescription: 'Проектируем спокойные, функциональные интерьеры квартир и загородных домов.', accentColor: '#bd8b62', forestColor: '#243330',
  }
  if (templateId === 'manicure') return {
    templateId, brandName: 'Анна Белова', tagline: 'Мастер маникюра · Москва', city: 'Москва, Большая Пироговская улица', phone: '+7 (900) 000-00-00', telegramUrl: 'https://t.me/', years: 6, projectsCompleted: 0,
    metaTitle: 'Анна Белова — мастер маникюра в Москве', metaDescription: 'Маникюр за 1,5 часа. Бережный уход, чистая работа и стойкое покрытие в уютной студии в Москве.', accentColor: '#c66b72', forestColor: '#47333b',
  }
  return {
    templateId,
    brandName: 'Чуваш Строй',
    tagline: 'Строим с характером. Отвечаем за результат.',
    city: 'Ногинск и Московская область',
    phone: '+7 (___) ___-__-__',
    telegramUrl: 'https://t.me/',
    years: 12,
    projectsCompleted: 86,
    metaTitle: process.env.SITE_META_TITLE ?? 'Чуваш Строй — строительство домов в Ногинске и области',
    metaDescription: process.env.SITE_META_DESCRIPTION ?? 'Фундамент, стены, кровля и реконструкция частных домов. Одна команда, понятный план и связь с бригадиром на каждом этапе.',
    accentColor: '#e85f31',
    forestColor: '#263d36',
  }
}

export function getDefaultLandingSections(templateId: LandingTemplateId = getConfiguredTemplate()): LandingSection[] {
  if (templateId === 'construction') return defaultLandingSections
  if (templateId === 'manicure') return manicureLandingSections

  const sections = structuredClone(defaultLandingSections)
  const hero = sections.find((section) => section.type === 'hero')!
  const services = sections.find((section) => section.type === 'services')!
  const projects = sections.find((section) => section.type === 'projects')!
  const about = sections.find((section) => section.type === 'about')!
  const contact = sections.find((section) => section.type === 'contact')!

  if (templateId === 'cafe') {
    hero.eyebrow = 'КОФЕЙНЯ · МОСКВА'; hero.title = 'Хорошее утро'; hero.subtitle = 'начинается здесь'; hero.body = 'Кофе свежей обжарки, булочки из печи и столик у окна. Загляните по пути или останьтесь подольше.'; hero.imageUrl = 'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=2200&q=90'; hero.ctaLabel = 'Забронировать столик'; hero.secondaryLabel = 'Посмотреть меню'
    services.eyebrow = 'МЕНЮ НА КАЖДЫЙ ДЕНЬ'; services.title = 'Просто вкусно'; services.subtitle = 'и с душой'; services.body = 'Готовим небольшими партиями и выбираем продукты у местных поставщиков.'; services.items = [{ title: 'Кофе', text: 'Эспрессо, фильтр и молочные напитки на зерне собственной обжарки.' }, { title: 'Завтраки', text: 'Каша, тосты и сырники — весь день.' }, { title: 'Из печи', text: 'Круассаны и булочки выпекаем каждое утро.' }]
    projects.type = 'custom'; projects.id = 'cafe-menu'; projects.eyebrow = 'НЕБОЛЬШОЕ МЕСТО, БОЛЬШАЯ ЛЮБОВЬ К КОФЕ'; projects.title = 'Наш уголок'; projects.subtitle = 'в центре города'; projects.body = 'Тёплый свет, винил по выходным и места, где можно выдохнуть.'; projects.imageUrl = 'https://images.unsplash.com/photo-1445116572660-236099ec97a0?auto=format&fit=crop&w=1200&q=85'; projects.items = [{ title: 'У окна', text: 'Любимый столик для неспешного завтрака.' }, { title: 'Свежая выпечка', text: 'Круассаны и булочки из нашей печи каждый день.' }, { title: 'Кофе с собой', text: 'Загляните за чашкой по дороге на работу.' }]
    about.eyebrow = 'НАША ФИЛОСОФИЯ'; about.title = 'Не торопим'; about.subtitle = 'ваше утро'; about.body = 'Мы открыли кофейню как место встречи соседей. Здесь помнят постоянных гостей и всегда найдут столик для разговора.'; about.imageUrl = 'https://images.unsplash.com/photo-1445116572660-236099ec97a0?auto=format&fit=crop&w=1300&q=85'; about.ctaLabel = 'Заглянуть сегодня'
    contact.eyebrow = 'КАЖДЫЙ ДЕНЬ · 08:00–21:00'; contact.title = 'Ваш столик'; contact.subtitle = 'уже ждёт'; contact.body = 'Оставьте номер — мы перезвоним и поможем выбрать удобное время.'; contact.ctaLabel = 'Позвоните мне'
    return sections.filter((section) => !['calculator', 'news'].includes(section.type))
  }

  hero.eyebrow = 'ИНТЕРЬЕРНОЕ БЮРО · САНКТ-ПЕТЕРБУРГ'; hero.title = 'Дом, который'; hero.subtitle = 'чувствует вас'; hero.body = 'Создаём сдержанные интерьеры с продуманным светом, честными материалами и пространством для вашей жизни.'; hero.imageUrl = 'https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=2200&q=90'; hero.ctaLabel = 'Обсудить проект'; hero.secondaryLabel = 'Наш подход'
  services.eyebrow = 'ОТ ИДЕИ ДО ПЕРЕЕЗДА'; services.title = 'Ведём проект'; services.subtitle = 'целиком'; services.body = 'Один контакт, ясные решения и бережное отношение к срокам и бюджету.'; services.items = [{ title: 'Планировка', text: 'Находим удобный сценарий для каждого метра.' }, { title: 'Дизайн-проект', text: 'Собираем материалы, свет и мебель в цельную историю.' }, { title: 'Комплектация', text: 'Подбираем предметы и контролируем поставки.' }, { title: 'Авторский надзор', text: 'Следим, чтобы реализация совпала с замыслом.' }]
  projects.type = 'custom'; projects.id = 'atelier-approach'; projects.eyebrow = 'ИЗБРАННЫЕ ПРОЕКТЫ'; projects.title = 'Разные истории'; projects.subtitle = 'один внимательный подход'; projects.body = 'Квартиры, загородные дома и пространства для небольших команд.'; projects.imageUrl = 'https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1200&q=85'; projects.items = [{ title: 'Тихий центр', text: 'Квартира 82 м² · Санкт-Петербург' }, { title: 'Дом у сосен', text: 'Загородный дом 164 м² · Репино' }, { title: 'Мягкий контраст', text: 'Квартира 61 м² · Петроградская сторона' }]
  about.eyebrow = 'БЮРО «ЛИНИЯ СВЕТА»'; about.title = 'Красота — это'; about.subtitle = 'когда удобно'; about.body = 'Мы проектируем интерьеры вокруг привычек и ритма жизни людей. Без лишнего декора, зато с вниманием к фактуре, свету и ежедневным мелочам.'; about.imageUrl = 'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=1300&q=85'; about.ctaLabel = 'Познакомиться с бюро'
  contact.eyebrow = 'ПЕРВАЯ ВСТРЕЧА — ЗНАКОМСТВО'; contact.title = 'Расскажите'; contact.subtitle = 'о вашем пространстве'; contact.body = 'Оставьте контакты и пару слов о задаче. Мы свяжемся, чтобы назначить встречу и обсудить следующий шаг.'; contact.ctaLabel = 'Назначить встречу'
  return sections.filter((section) => !['calculator', 'news'].includes(section.type))
}

export const defaultLandingSections: LandingSection[] = [
  { id: 'hero', type: 'hero', enabled: true, eyebrow: 'СТРОИТЕЛЬСТВО ЧАСТНЫХ ДОМОВ · НОГИНСК И ОБЛАСТЬ', title: 'Строим дома', subtitle: 'На совесть и надолго', body: 'От первого выезда на участок до приемки работ. Одна команда, понятный план и бригадир на связи на каждом этапе.', imageUrl: 'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=2200&q=90', ctaLabel: 'Обсудить строительство', secondaryLabel: 'Посмотреть объекты', items: [] },
  { id: 'services', type: 'services', enabled: true, eyebrow: '01 / ПОЛНЫЙ ЦИКЛ', title: 'Каждый этап', subtitle: 'в одних руках', body: 'Подбираем решение под участок, проект и бюджет. За последовательность работ и качество отвечает одна команда.', imageUrl: '', ctaLabel: '', secondaryLabel: '', items: [
    { title: 'Фундамент', text: 'Учитываем грунт и нагрузки, подбираем основание под ваш проект.' },
    { title: 'Коробка и стены', text: 'Возводим стены, выполняем утепление и подготовку фасада.' },
    { title: 'Кровля', text: 'Монтируем стропильную систему, покрытие и водоотвод.' },
    { title: 'Реконструкция', text: 'Обследуем дом, определяем объем работ и согласуем порядок.' },
  ] },
  { id: 'calculator', type: 'calculator', enabled: true, eyebrow: '02 / ПРЕДВАРИТЕЛЬНЫЙ РАСЧЕТ', title: 'Сколько стоит', subtitle: 'ваш проект', body: 'Укажите тип работ и площадь, чтобы получить ориентир. Точную смету подготовим после изучения проекта и участка.', imageUrl: 'https://images.unsplash.com/photo-1635424710928-7d8d6a819f4a?auto=format&fit=crop&w=1200&q=85', ctaLabel: 'Обсудить расчет', secondaryLabel: '', items: [] },
  { id: 'projects', type: 'projects', enabled: true, eyebrow: '03 / НАШ ОПЫТ В ДЕЛЕ', title: 'Реальные объекты', subtitle: 'и понятный результат', body: '', imageUrl: '', ctaLabel: 'Обсудить ваш объект', secondaryLabel: '', items: [] },
  { id: 'news', type: 'news', enabled: true, eyebrow: '04 / ИЗ РАБОЧЕГО ДНЕВНИКА', title: 'Новости со стройки', subtitle: 'по делу', body: 'Показываем ход работ, делимся решениями и рассказываем о новых объектах.', imageUrl: '', ctaLabel: '', secondaryLabel: '', items: [] },
  { id: 'about', type: 'about', enabled: true, eyebrow: '05 / ОТВЕЧАЕМ ЗА КАЖДЫЙ ЭТАП', title: 'Работаем открыто', subtitle: 'от замера до сдачи', body: 'Вы общаетесь напрямую с бригадиром. До начала работ согласуем этапы и смету, а по ходу строительства держим вас в курсе.', imageUrl: 'https://images.unsplash.com/photo-1504307651254-35680f356dfd?auto=format&fit=crop&w=1300&q=85', ctaLabel: 'Познакомиться с бригадой', secondaryLabel: '', items: [] },
  { id: 'contact', type: 'contact', enabled: true, eyebrow: '06 / ОБСУДИМ ВАШУ ЗАДАЧУ', title: 'Есть проект?', subtitle: 'Давайте обсудим', body: 'Расскажите, что планируете. Бригадир уточнит детали и предложит удобное время для разговора или встречи на участке.', imageUrl: '', ctaLabel: 'Отправить заявку', secondaryLabel: '', items: [] },
]

export const manicureLandingSections: LandingSection[] = [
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
