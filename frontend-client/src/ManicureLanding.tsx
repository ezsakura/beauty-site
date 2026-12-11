import { useEffect, useMemo, useState, type FormEvent } from 'react'
import './manicure.css'
import './brows.css'
import { notify } from './notifications'
import {
  ArrowDown, ArrowRight, ArrowUpRight, BadgeCheck, Clock3, Droplets, Heart,
  MapPin, Menu, MessageCircle, Phone, Scissors, ShieldCheck, Sparkles, Star, X,
} from 'lucide-react'
import { normalizeMaxContact, normalizeTelegramContact } from './contactIdentifiers'

type Item = { title: string; text: string; imageUrl?: string }
type Section = { id: string; type: string; enabled: boolean; eyebrow: string; title: string; subtitle: string; body: string; imageUrl: string; ctaLabel: string; secondaryLabel: string; items: Item[] }
type ManicureContent = {
  brandName: string; tagline: string; templateId: string
  projects: Array<{ id: string; title: string; category?: string; image_url: string; description?: string }>
  completedProjects?: Array<{ id: string; title: string; category?: string; image_url: string; description?: string }>
  years: number; city: string; phone: string; telegramUrl: string; metaTitle: string; sections: Section[]
  manicureServices?: Array<{ id: string; title: string; description: string; price: number }>
  reviews?: Array<{ id: string; name: string; body: string; service: string | null; visitAt: string | null; rating: number; status: string }>
}
type BookableService = { id: string; title: string; description: string; price: number; durationMinutes: number; isAddon: boolean }

const galleryFallbacks = [
  'https://images.unsplash.com/photo-1697771662409-e670b8aa2bdb?auto=format&fit=crop&w=900&q=85',
  'https://images.unsplash.com/photo-1571290274554-6a2eaa771e5f?auto=format&fit=crop&w=900&q=85',
  'https://images.unsplash.com/photo-1604654894610-df63bc536371?auto=format&fit=crop&w=900&q=85',
  'https://images.unsplash.com/photo-1610992015732-2449b76344bc?auto=format&fit=crop&w=900&q=85',
]

const serviceIcons = [Scissors, Sparkles, Star, Heart, BadgeCheck, Droplets]
const hygieneIcons = [Droplets, ShieldCheck, BadgeCheck, Sparkles]
const phoneHref = (phone: string) => `tel:${phone.replace(/[^+\d]/g, '')}`
const moscowToday = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}
const moscowBookingDateMax = (today: string) => {
  const [year, month, day] = today.split('-').map(Number)
  const nextMonthStart = new Date(Date.UTC(year, month, 1))
  const lastDay = new Date(Date.UTC(nextMonthStart.getUTCFullYear(), nextMonthStart.getUTCMonth() + 1, 0)).getUTCDate()
  nextMonthStart.setUTCDate(Math.min(day, lastDay))
  return nextMonthStart.toISOString().slice(0, 10)
}
const sectionFor = (content: ManicureContent, id: string) => content.sections.find((section) => section.id === id)

export default function ManicureLanding({ content }: { content: ManicureContent }) {
  const isBrows = content.templateId === 'brows'
  const [menuOpen, setMenuOpen] = useState(false)
  const bookingDateMin = moscowToday()
  const bookingDateMax = moscowBookingDateMax(bookingDateMin)
  const [addressInfo, setAddressInfo] = useState(content.city)
  const [serviceCatalog, setServiceCatalog] = useState<BookableService[]>([])
  const services = serviceCatalog.length ? serviceCatalog.filter((service) => !service.isAddon) : (content.manicureServices ?? []).map((service) => ({ ...service, durationMinutes: 60, isAddon: false }))
  const galleryWorks = [...(content.projects ?? []), ...(content.completedProjects ?? [])]
  const addons = serviceCatalog.filter((service) => service.isAddon)
  const [form, setForm] = useState({ name: '', phone: '', telegramUsername: '', maxUsername: '', service: '', date: '', time: '', message: '', consent: false, promoFirstVisit: false })
  const [contactChannels, setContactChannels] = useState({ telegram: false, max: false })
  const [contactTouched, setContactTouched] = useState({ telegram: false, max: false })
  const [bookingReceipt, setBookingReceipt] = useState<{ totalPrice: number; discountPercent: number } | null>(null)
  const [selectedAddons, setSelectedAddons] = useState<string[]>([])
  const [bookingUrl, setBookingUrl] = useState<string | null>(null)
  const [showTelegramModal, setShowTelegramModal] = useState(false)
  const [telegramLinkOpened, setTelegramLinkOpened] = useState(false)
  const selectedServiceIds = [form.service, ...selectedAddons].filter(Boolean)
  const selectedServices = serviceCatalog.filter((service) => selectedServiceIds.includes(service.id))
  const estimatedPrice = selectedServices.reduce((sum, service) => sum + service.price, 0)
  const estimatedDuration = selectedServices.reduce((sum, service) => sum + service.durationMinutes, 0)
  const [availableTimes, setAvailableTimes] = useState<string[]>([])
  const [blockedTimes, setBlockedTimes] = useState<Array<{ time: string; reason: string }>>([])
  const [isWorkingDay, setIsWorkingDay] = useState<boolean | null>(null)
  const timeOptions = [...availableTimes.map((time) => ({ time, reason: '' })), ...blockedTimes].sort((a, b) => a.time.localeCompare(b.time))
  const [availabilityState, setAvailabilityState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [formState, setFormState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [tickerPaused, setTickerPaused] = useState(false)
  const enabledSections = useMemo(() => content.sections.filter((section) => section.enabled), [content.sections])
  const contact = sectionFor(content, 'contact')
  const bookingHref = `#${contact?.id ?? 'contact'}`
  const mapAddress = addressInfo.trim() || content.city

  useEffect(() => {
    if (!menuOpen || window.matchMedia('(min-width: 761px)').matches) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  useEffect(() => {
    fetch('/api/site-config').then((response) => response.ok ? response.json() : null).then((config) => {
      if (!config) return
      const configuredAddress = (config.niche_settings as { addressInfo?: string } | undefined)?.addressInfo?.trim()
      setContactChannels({ telegram: Boolean(config.telegramEnabled), max: Boolean(config.maxEnabled) })
      if (configuredAddress) setAddressInfo(configuredAddress)
      if (config.services) {
        setServiceCatalog(config.services.map((service: BookableService) => ({ ...service, price: Number(service.price) })))
        setForm((current) => ({ ...current, service: config.services.find((item: BookableService) => !item.isAddon)?.id ?? '' }))
      }
      const theme = config.theme_config as { primaryColor?: string; font?: string }
      if (theme.primaryColor) { document.documentElement.dataset.primaryColor = theme.primaryColor; document.documentElement.style.setProperty('--primary-color', theme.primaryColor) }
      if (theme.font) document.documentElement.style.setProperty('--tenant-font', theme.font)
    }).catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!form.date || !selectedServiceIds.length) {
      setAvailableTimes([])
      setBlockedTimes([])
      setIsWorkingDay(null)
      setAvailabilityState('idle')
      return
    }
    const controller = new AbortController()
    setAvailabilityState('loading')
    fetch(`/api/slots?date=${encodeURIComponent(form.date)}&serviceIds=${encodeURIComponent(selectedServiceIds.join(','))}`, { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json() as { times?: string[]; blockedTimes?: Array<{ time: string; reason: string }>; isWorkingDay?: boolean; error?: string }
        if (!response.ok) throw new Error(result.error ?? 'Не удалось проверить расписание')
        setAvailableTimes(result.times ?? [])
        setBlockedTimes(result.blockedTimes ?? [])
        setIsWorkingDay(result.isWorkingDay ?? false)
        setForm((current) => current.time && !result.times?.includes(current.time) ? { ...current, time: '' } : current)
        setAvailabilityState('ready')
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setAvailabilityState('error')
        notify(error instanceof Error ? error.message : 'Не удалось проверить расписание', 'error')
      })
    return () => controller.abort()
  }, [form.date, form.service, selectedAddons.join(',')])

  function selectService(title: string) {
    const service = services.find((item) => item.title === title)
    if (service) setForm((current) => ({ ...current, service: service.id }))
    document.querySelector(bookingHref)?.scrollIntoView({ behavior: 'smooth' })
  }

  function formatPhone(value: string) {
    const digits = value.replace(/\D/g, '').replace(/^[78]/, '').slice(0, 10)
    let formatted = `+7 (${digits.slice(0, 3)}`
    if (digits.length >= 3) formatted += ')'
    if (digits.length > 3) formatted += ` ${digits.slice(3, 6)}`
    if (digits.length > 6) formatted += `-${digits.slice(6, 8)}`
    if (digits.length > 8) formatted += `-${digits.slice(8, 10)}`
    return formatted
  }

  async function submitBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const telegram = normalizeTelegramContact(form.telegramUsername)
    const max = contactChannels.max ? normalizeMaxContact(form.maxUsername) : ''
    setContactTouched({ telegram: true, max: true })
    if (telegram === null || max === null) {
      setFormState('error')
      return
    }
    setBookingReceipt(null)
    setFormState('sending')
    try {
      const response = await fetch('/api/bookings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, phone: form.phone, telegramUsername: telegram, maxUsername: max, serviceIds: selectedServiceIds, date: form.date, time: form.time, notes: form.message, promoFirstVisit: form.promoFirstVisit, consent: true }),
      })
      const result = await response.json().catch(() => ({})) as { error?: string; telegramReminderUrl?: string | null; totalPrice?: number; discountPercent?: number }
      if (!response.ok) throw new Error(result.error ?? 'Не удалось отправить заявку. Попробуйте ещё раз.')
      setBookingUrl(result.telegramReminderUrl ?? null)
      setBookingReceipt({ totalPrice: Number(result.totalPrice ?? estimatedPrice), discountPercent: Number(result.discountPercent ?? 0) })
      setTelegramLinkOpened(false)
      setShowTelegramModal(Boolean(result.telegramReminderUrl))
      setFormState('sent')
      notify(isBrows ? 'Запись отправлена — мастер скоро свяжется с вами.' : 'Заявка отправлена — Анна скоро свяжется с вами.')
      setForm({ name: '', phone: '', telegramUsername: '', maxUsername: '', service: services[0]?.id ?? '', date: '', time: '', message: '', consent: false, promoFirstVisit: false })
      setContactTouched({ telegram: false, max: false })
      setSelectedAddons([])
    } catch (error) {
      setFormState('error')
      notify(error instanceof Error ? error.message : 'Не удалось отправить заявку. Попробуйте ещё раз.', 'error')
    }
  }

  const telegramError = contactTouched.telegram && form.telegramUsername.trim() && normalizeTelegramContact(form.telegramUsername) === null
    ? 'Укажите @username или ссылку t.me/username. Имя: латиница, цифры и _, от 5 до 32 символов.'
    : ''
  const maxError = contactTouched.max && form.maxUsername.trim() && normalizeMaxContact(form.maxUsername) === null
    ? 'Укажите username MAX, ссылку max.ru/username или корректный номер телефона.'
    : ''

  return <div className={`manicure-site ${content.templateId === 'brows' ? 'brows-site' : ''}`} id="top">
    <header className="manicure-header">
      <a className="manicure-name" href="#top" aria-hidden={menuOpen || undefined} tabIndex={menuOpen ? -1 : undefined}><span>{content.brandName}</span><small>{content.tagline}</small></a>
      <nav id="manicure-navigation" className={`manicure-nav ${menuOpen ? 'is-open' : ''}`} aria-label="Разделы сайта">
        {[['services', 'Услуги'], ['about', 'Обо мне'], ['manicure-gallery', 'Работы'], ['contact', 'Запись']].map(([id, label]) =>
          enabledSections.some((section) => section.id === id) && <a href={`#${id}`} key={id} onClick={() => setMenuOpen(false)}>{label}</a>)}
      </nav>
      <a className="manicure-header-phone" href={phoneHref(content.phone)} aria-hidden={menuOpen || undefined} tabIndex={menuOpen ? -1 : undefined}><Phone size={15} />{content.phone}</a>
      <button className="manicure-menu-toggle" type="button" aria-label={menuOpen ? 'Закрыть меню' : 'Открыть меню'} aria-expanded={menuOpen} aria-controls="manicure-navigation" onClick={() => setMenuOpen((open) => !open)}>{menuOpen ? <X size={21} /> : <Menu size={21} />}</button>
    </header>
    {menuOpen && <button className="manicure-menu-backdrop" type="button" aria-label="Закрыть меню" onClick={() => setMenuOpen(false)} />}

    <main className="manicure-main" inert={menuOpen}>
      {enabledSections.map((section, index) => {
        if (section.id === 'hero') return <section className="mn-hero" id={section.id} key={section.id} data-enter>
          <div className="mn-hero-copy"><span className="mn-kicker"><i />{section.eyebrow}</span><h1>{section.title}<br /><em>{section.subtitle}</em></h1><p>{section.body}</p><a className="mn-button mn-button-pink" href={bookingHref}>{section.ctaLabel}<ArrowRight size={17} /></a><a className="mn-hero-link" href="#manicure-benefits">Узнать о подходе <ArrowDown size={15} /></a></div>
          <div className="mn-hero-photo"><img src={section.imageUrl} alt={isBrows ? 'Мастер подбирает форму бровей' : 'Мастер аккуратно выполняет маникюр'} /><span className="mn-photo-note">Аккуратность<br />в каждом движении</span><span className="mn-photo-orbit" aria-hidden="true" /></div>
          <span className="mn-hero-index">01 <i /> 09</span>
        </section>

        if (section.id === 'manicure-benefits') return <section className="mn-benefits" id={section.id} key={section.id}>
          <div className="mn-section-head"><span className="mn-kicker">{section.eyebrow}</span><h2>{section.title} <em>{section.subtitle}</em></h2></div>
          <div className="mn-benefits-row">{section.items.map((item, itemIndex) => {
            const Icon = [BadgeCheck, Clock3, Sparkles][itemIndex % 3]
            return <article key={`${section.id}-${itemIndex}`} className="mn-benefit"><span className="mn-icon-disc"><Icon size={21} /></span><div><strong>{item.title}</strong><p>{item.text}</p></div></article>
          })}</div>
        </section>

        if (section.id === 'services') return <section className="mn-services" id={section.id} key={section.id}>
          <div className="mn-section-head mn-services-head"><span className="mn-kicker">{section.eyebrow}</span><h2>{section.title}<br /><em>{section.subtitle}</em></h2><p>{section.body}</p></div>
          <div className="mn-service-grid">{(services.length ? services : section.items).map((item, itemIndex) => {
            const Icon = serviceIcons[itemIndex % serviceIcons.length]
            const title = item.title
            const description = 'description' in item ? item.description : item.text
            return <article className="mn-service-card" key={`${section.id}-${itemIndex}`} style={{ animationDelay: `${itemIndex * 90}ms` }}>
              <span className="mn-service-num">0{itemIndex + 1}</span><span className="mn-service-icon"><Icon size={22} strokeWidth={1.6} /></span><h3>{title}</h3><p>{description}{'price' in item ? ` · ${new Intl.NumberFormat('ru-RU').format(item.price)} ₽` : ''}</p><button type="button" onClick={() => selectService(title)}>Выбрать услугу <ArrowUpRight size={15} /></button>
            </article>
          })}</div>
          <div className="mn-price-note"><p>{isBrows ? 'Точная стоимость зависит от выбранной процедуры и особенностей ваших ресниц и бровей. Обсудим её до начала визита.' : 'Точная стоимость зависит от длины, состояния ногтей и сложности дизайна. Обсудим её до начала процедуры.'}</p><a className="mn-button mn-button-outline" href={bookingHref}>{section.ctaLabel}<ArrowRight size={16} /></a></div>
        </section>

        if (section.id === 'about') return <section className="mn-about" id={section.id} key={section.id}>
          <div className="mn-about-photo"><img src={section.imageUrl} alt={isBrows ? 'Портрет мастера по ресницам и бровям' : 'Нежный розовый дизайн маникюра'} /><span>01 / МОЯ ФИЛОСОФИЯ</span></div>
          <div className="mn-about-copy"><span className="mn-kicker">{section.eyebrow}</span><h2>{section.title}<br /><em>{section.subtitle}</em></h2><p>{section.body}</p><div className="mn-about-facts"><div><strong>{content.years}<small>+</small></strong><span>лет в профессии</span></div><div><strong>1:1</strong><span>внимание каждому гостю</span></div><div><strong>{isBrows ? '150' : '90'}</strong><span>минут на процедуру</span></div></div><a className="mn-text-link" href={bookingHref}>{section.ctaLabel}<ArrowRight size={17} /></a></div>
        </section>

        if (section.id === 'manicure-reviews') return <section className="mn-review" id={section.id} key={section.id}>
          <div className="mn-review-image"><img src={section.imageUrl} alt={isBrows ? 'Отзывы клиентов о процедурах для ресниц и бровей' : 'Маникюр в мягких розовых тонах'} /></div><div className="mn-review-copy"><span className="mn-kicker">{section.eyebrow}</span><span className="mn-review-note"><Star size={15} /> НАСТОЯЩИЕ ВПЕЧАТЛЕНИЯ ПОСЛЕ ВИЗИТА</span><h2>{section.title}<br /><em>{section.subtitle}</em></h2><p>{section.body}</p>{section.items.map((item, itemIndex) => <div className="mn-review-prompt" key={`${section.id}-${itemIndex}`}><strong>{item.title}</strong><span>{item.text}</span></div>)}<a className="mn-button mn-button-pink" href={bookingHref}>{section.ctaLabel}<ArrowRight size={17} /></a></div>
        </section>

        if (section.id === 'manicure-gallery') return <section className="mn-gallery" id={section.id} key={section.id}>
          <div className="mn-gallery-heading"><div><span className="mn-kicker">{section.eyebrow}</span><h2>{section.title}<br /><em>{section.subtitle}</em></h2></div><p>{section.body}</p></div>
          <div className="mn-gallery-grid">{(galleryWorks.length ? galleryWorks : section.items).map((item, itemIndex) => <a className={`mn-gallery-tile mn-gallery-${itemIndex + 1}`} key={`${section.id}-${'id' in item ? item.id : itemIndex}`} href={bookingHref} aria-label={`Записаться: ${item.title}`}><img src={'image_url' in item ? item.image_url : item.imageUrl || galleryFallbacks[itemIndex % galleryFallbacks.length]} alt={item.title} loading="lazy" /><span><strong>{item.title}</strong><ArrowUpRight size={17} /></span></a>)}</div>
          <a className="mn-gallery-cta" href={bookingHref}>{section.ctaLabel}<ArrowRight size={16} /></a>
        </section>

        if (section.id === 'manicure-offer') return <section className="mn-marquee" id={section.id} key={section.id}>
          <button className="mn-marquee-pause" type="button" onClick={() => setTickerPaused((value) => !value)} aria-label={tickerPaused ? 'Продолжить бегущую строку' : 'Приостановить бегущую строку'}>{tickerPaused ? 'Продолжить' : 'Пауза'}</button>
          <a className="mn-marquee-link" href={bookingHref} onClick={() => setForm((current) => ({ ...current, promoFirstVisit: true }))} aria-label="Получить скидку 15 процентов на первый визит и перейти к записи">
            <div className={`mn-marquee-track ${tickerPaused ? 'is-paused' : ''}`} aria-hidden="true">
              {[0, 1].map((group) => <div className="mn-marquee-group" key={group}>{Array.from({ length: 2 }, (_, copy) => <span className="mn-marquee-copy" key={copy}>Получить 15% скидки на первый визит<b>✳</b>Запишитесь онлайн<b>♥</b></span>)}</div>)}
            </div>
          </a>
          <a className="mn-marquee-cta" href={bookingHref} onClick={() => setForm((current) => ({ ...current, promoFirstVisit: true }))}>Получить скидку <ArrowRight size={15} /></a>
        </section>

        if (section.id === 'manicure-hygiene') return <section className="mn-hygiene" id={section.id} key={section.id}>
          <div className="mn-hygiene-head"><span className="mn-kicker">{section.eyebrow}</span><h2>{section.title}<br /><em>{section.subtitle}</em></h2><p>{section.body}</p></div>
          <div className="mn-hygiene-list">{section.items.map((item, itemIndex) => {
            const Icon = hygieneIcons[itemIndex % hygieneIcons.length]
            return <article key={`${section.id}-${itemIndex}`}><span className="mn-hygiene-icon"><Icon size={21} /></span><div><strong>{item.title}</strong><p>{item.text}</p></div><span className="mn-hygiene-check">✓</span></article>
          })}</div>
        </section>

        if (section.id === 'contact') return <section className="mn-contact" id={section.id} key={section.id}>
          <div className="mn-contact-copy"><span className="mn-kicker">{section.eyebrow}</span><h2>{section.title}<br /><em>{section.subtitle}</em></h2><p>{section.body}</p><a className="mn-contact-phone" href={phoneHref(content.phone)}><Phone size={17} />{content.phone}</a><a className="mn-contact-telegram" href={content.telegramUrl} target="_blank" rel="noreferrer"><MessageCircle size={17} />Написать в Telegram<ArrowUpRight size={15} /></a></div>
          <form className="mn-booking-form" onSubmit={submitBooking}>
            <span>ФОРМА ЗАПИСИ</span>
            <h3>Подберём удобное время</h3>
            <div className="mn-studio-address"><MapPin size={18} /><div><strong>Адрес студии</strong><span>{mapAddress}</span><a href={`https://yandex.ru/maps/?text=${encodeURIComponent(mapAddress)}`} target="_blank" rel="noreferrer">Построить маршрут <ArrowUpRight size={14} /></a></div></div>
            {formState === 'sent' && <div className="mn-form-message">
              Запись отправлена мастеру. Адрес студии: {mapAddress}. {bookingReceipt && <>Итого: {new Intl.NumberFormat('ru-RU').format(bookingReceipt.totalPrice)} ₽{bookingReceipt.discountPercent > 0 ? ' · скидка 15% применена' : ''}. </>}
              {bookingUrl && <>Чтобы получить напоминание, {telegramLinkOpened ? 'ссылка на бота уже открыта. Нажмите «Старт» в Telegram.' : <a href={bookingUrl} target="_blank" rel="noreferrer" onClick={() => { setTelegramLinkOpened(true); setShowTelegramModal(false) }}>подключите Telegram</a>}.</>}
            </div>}
            <input type="hidden" name="promo_first_visit" value={form.promoFirstVisit ? 'true' : 'false'} />
            <label>Услуга<select required value={form.service} onChange={(event) => setForm({ ...form, service: event.target.value, time: '' })}><option value="">Выберите услугу</option>{services.map((service) => <option key={service.id} value={service.id}>{service.title} · {new Intl.NumberFormat('ru-RU').format(service.price)} ₽</option>)}</select></label>
            {addons.length > 0 && <fieldset><legend>Дополнительные опции</legend>{addons.map((addon) => <label className="mn-consent" key={addon.id}><input type="checkbox" checked={selectedAddons.includes(addon.id)} onChange={(event) => setSelectedAddons((current) => event.target.checked ? [...current, addon.id] : current.filter((id) => id !== addon.id))} /><span>{addon.title} · {new Intl.NumberFormat('ru-RU').format(addon.price)} ₽ · {addon.durationMinutes} мин.</span></label>)}</fieldset>}
            <p className="mn-form-message">Итого: {new Intl.NumberFormat('ru-RU').format(estimatedPrice)} ₽ · {estimatedDuration} мин.{form.promoFirstVisit ? ' · право на скидку проверится при записи' : ''}</p>
            <label>Дата визита<input type="date" required min={bookingDateMin} max={bookingDateMax} value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value, time: '' })} /></label>
            <label>Время<select required disabled={!form.date || availabilityState !== 'ready' || !isWorkingDay || availableTimes.length === 0} value={form.time} onChange={(event) => setForm({ ...form, time: event.target.value })}><option value="">{!form.date ? 'Сначала выберите дату' : availabilityState === 'loading' ? 'Проверяем время…' : availabilityState === 'error' ? 'Расписание временно недоступно' : !isWorkingDay ? 'В этот день студия не работает' : availableTimes.length === 0 ? 'Свободного времени нет' : 'Выберите время'}</option>{timeOptions.map(({ time, reason }) => <option key={`${time}-${reason}`} value={time} disabled={Boolean(reason)}>{reason ? `${time} — ${reason === 'Занято' ? reason : `Занято (${reason})`}` : time}</option>)}</select></label>
            {services.length === 0 && <p className="mn-form-message">Услуги пока не добавлены. Мастер скоро откроет запись.</p>}
            <label>Ваше имя<input autoComplete="name" required minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Как к вам обращаться" /></label>
            <label>Номер телефона<input autoComplete="tel" required type="tel" inputMode="tel" pattern="\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}" maxLength={18} value={form.phone} onChange={(event) => setForm({ ...form, phone: formatPhone(event.target.value) })} placeholder="+7 (___) ___-__-__" /></label>
            <label>Telegram (необязательно)
              <input type="text" autoComplete="off" placeholder="@username или t.me/username" value={form.telegramUsername} aria-invalid={Boolean(telegramError)} aria-describedby={telegramError ? 'telegram-contact-error' : undefined} onBlur={() => setContactTouched((current) => ({ ...current, telegram: true }))} onChange={(event) => setForm({ ...form, telegramUsername: event.target.value })} />
              {telegramError && <small id="telegram-contact-error" className="mn-field-error" role="alert">{telegramError}</small>}
            </label>
            {contactChannels.max && <label>MAX (необязательно)
              <input type="text" autoComplete="off" placeholder="@username, max.ru/username или телефон" value={form.maxUsername} aria-invalid={Boolean(maxError)} aria-describedby={maxError ? 'max-contact-error' : undefined} onBlur={() => setContactTouched((current) => ({ ...current, max: true }))} onChange={(event) => setForm({ ...form, maxUsername: event.target.value })} />
              {maxError && <small id="max-contact-error" className="mn-field-error" role="alert">{maxError}</small>}
            </label>}
            <label>Пожелания<textarea rows={3} maxLength={2000} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} placeholder="Пожелания к визиту или дизайну" /></label>
            <label className="mn-consent"><input required type="checkbox" checked={form.consent} onChange={(event) => setForm({ ...form, consent: event.target.checked })} /><span>Согласна на обработку персональных данных для ответа на обращение.</span></label>
            <button className="mn-button mn-button-pink" disabled={formState === 'sending' || services.length === 0 || availabilityState === 'error'}>{formState === 'sending' ? 'Отправляем…' : section.ctaLabel}<ArrowRight size={17} /></button>
          </form>
        </section>

        if (section.type === 'custom') return <section className="mn-extra" id={section.id} key={section.id} style={{ order: index }}><div><span className="mn-kicker">{section.eyebrow}</span><h2>{section.title} {section.subtitle && <em>{section.subtitle}</em>}</h2><p>{section.body}</p></div>{section.imageUrl && <img src={section.imageUrl} alt="" />}{section.items.map((item, itemIndex) => <article key={`${section.id}-${itemIndex}`}><strong>{item.title}</strong><p>{item.text}</p></article>)}</section>
        return null
      })}
      {content.reviews?.some((review) => review.status === 'APPROVED') && <section className="mn-approved-reviews" aria-labelledby="approved-reviews-title">
        <div className="mn-approved-reviews-head"><span className="mn-kicker">ОТЗЫВЫ ПОСЕТИТЕЛЕЙ</span><h2 id="approved-reviews-title">Впечатления <em>после визита</em></h2></div>
        <div className="mn-approved-reviews-grid">{content.reviews.filter((review) => review.status === 'APPROVED').map((review) => <article className="mn-approved-review" key={review.id}>
          <div className="mn-approved-review-rating" aria-label={`Оценка ${review.rating} из 5`}><Star size={15} fill="currentColor" /> {review.rating}/5</div>
          <p>{review.body}</p>
          <footer><strong>{review.name}</strong>{review.service && <span>{review.service}</span>}{review.visitAt && <time dateTime={review.visitAt}>{new Date(review.visitAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow' })}</time>}</footer>
        </article>)}</div>
      </section>}
    </main>

    {showTelegramModal && bookingUrl && <div className="news-modal-backdrop telegram-modal-backdrop" role="presentation"><section className="news-modal telegram-modal" role="dialog" aria-modal="true" aria-labelledby="telegram-booking-title"><div className="news-modal-header"><span>НАПОМИНАНИЕ О ВИЗИТЕ</span><span className="telegram-step">01 / 01</span></div><h2 id="telegram-booking-title">Будем на связи<br /><em>в Telegram</em></h2><p>Запись уже создана. Откройте бота и нажмите «Старт» — тогда мы сможем напомнить о визите за 24 часа.</p><p className="telegram-modal-address"><MapPin size={17} />Адрес студии: {mapAddress}</p><div className="telegram-modal-actions"><a className="mn-button mn-button-pink" href={bookingUrl} target="_blank" rel="noreferrer" onClick={() => { setTelegramLinkOpened(true); setShowTelegramModal(false) }}>Открыть Telegram <ArrowUpRight size={17} /></a><a className="mn-button mn-button-outline" href={`https://yandex.ru/maps/?text=${encodeURIComponent(mapAddress)}`} target="_blank" rel="noreferrer">Маршрут <ArrowUpRight size={16} /></a><button className="mn-button mn-button-outline" onClick={() => setShowTelegramModal(false)}>Позже</button></div><span className="telegram-modal-footnote">Это можно сделать один раз. Запись уже сохранена.</span></section></div>}
    <footer className="mn-footer" inert={menuOpen}>
      <div className="mn-footer-top"><div><span className="mn-kicker">БУДУ РАДА ВАС ВИДЕТЬ</span><h2>{content.brandName}</h2><p>{content.tagline}</p></div><div className="mn-footer-contact"><a href={phoneHref(content.phone)}><Phone size={16} />{content.phone}</a><span><MapPin size={16} />{mapAddress}</span><a href={content.telegramUrl} target="_blank" rel="noreferrer"><MessageCircle size={16} />Telegram</a></div></div>
      <div className="mn-map-wrap"><iframe title={`Яндекс Карты: ${mapAddress}`} src={`https://yandex.ru/map-widget/v1/?text=${encodeURIComponent(mapAddress)}&z=15&lang=ru_RU`} loading="eager" referrerPolicy="strict-origin-when-cross-origin" /><a href={`https://yandex.ru/maps/?text=${encodeURIComponent(mapAddress)}`} target="_blank" rel="noreferrer">Открыть адрес в Яндекс Картах <ArrowUpRight size={15} /></a></div>
      <div className="mn-footer-bottom"><span>© {new Date().getFullYear()} {content.brandName}</span><span>{isBrows ? 'Студия ресниц и бровей' : 'Сайт мастера маникюра'} · {mapAddress}</span></div>
    </footer>
  </div>
}
