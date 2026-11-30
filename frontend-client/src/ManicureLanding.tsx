import { useEffect, useMemo, useState, type FormEvent } from 'react'
import './manicure.css'
import { notify } from './notifications'
import {
  ArrowDown, ArrowRight, ArrowUpRight, BadgeCheck, Clock3, Droplets, Heart,
  MapPin, MessageCircle, Phone, Scissors, ShieldCheck, Sparkles, Star,
} from 'lucide-react'

type Item = { title: string; text: string; imageUrl?: string }
type Section = { id: string; type: string; enabled: boolean; eyebrow: string; title: string; subtitle: string; body: string; imageUrl: string; ctaLabel: string; secondaryLabel: string; items: Item[] }
type ManicureContent = {
  brandName: string; tagline: string; templateId: string; projects: Array<{ id: string; title: string; image_url: string }>
  years: number; city: string; phone: string; telegramUrl: string; metaTitle: string; sections: Section[]
  manicureServices?: Array<{ id: string; title: string; description: string; price: number }>
}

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
const sectionFor = (content: ManicureContent, id: string) => content.sections.find((section) => section.id === id)

export default function ManicureLanding({ content }: { content: ManicureContent }) {
  const services = content.manicureServices ?? []
  const [form, setForm] = useState({ name: '', phone: '', telegramUsername: '', service: '', date: '', time: '', message: '', consent: false })
  const [availableTimes, setAvailableTimes] = useState<string[]>([])
  const [bookedTimes, setBookedTimes] = useState<string[]>([])
  const [availabilityState, setAvailabilityState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [formState, setFormState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [tickerPaused, setTickerPaused] = useState(false)
  const enabledSections = useMemo(() => content.sections.filter((section) => section.enabled), [content.sections])
  const contact = sectionFor(content, 'contact')
  const bookingHref = `#${contact?.id ?? 'contact'}`

  useEffect(() => {
    if (!form.date) {
      setAvailableTimes([])
      setBookedTimes([])
      setAvailabilityState('idle')
      return
    }
    const controller = new AbortController()
    setAvailabilityState('loading')
    fetch(`/api/public/manicure/availability?date=${encodeURIComponent(form.date)}`, { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json() as { times?: string[]; booked?: string[]; error?: string }
        if (!response.ok) throw new Error(result.error ?? 'Не удалось проверить расписание')
        setAvailableTimes(result.times ?? [])
        setBookedTimes(result.booked ?? [])
        setAvailabilityState('ready')
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setAvailabilityState('error')
        notify(error instanceof Error ? error.message : 'Не удалось проверить расписание', 'error')
      })
    return () => controller.abort()
  }, [form.date])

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
    setFormState('sending')
    try {
      const response = await fetch('/api/leads', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, phone: form.phone, telegramUsername: form.telegramUsername, service: form.service, appointmentSlot: `${form.date}T${form.time}`, message: form.message, consent: true }),
      })
      const result = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(result.error ?? 'Не удалось отправить заявку. Попробуйте ещё раз.')
      setFormState('sent')
      notify('Заявка отправлена — Анна скоро свяжется с вами.')
      setForm({ name: '', phone: '', telegramUsername: '', service: '', date: '', time: '', message: '', consent: false })
    } catch (error) {
      setFormState('error')
      notify(error instanceof Error ? error.message : 'Не удалось отправить заявку. Попробуйте ещё раз.', 'error')
    }
  }

  return <div className="manicure-site" id="top">
    <header className="manicure-header">
      <a className="manicure-name" href="#top"><span>{content.brandName}</span><small>{content.tagline}</small></a>
      <nav className="manicure-nav" aria-label="Разделы сайта">
        {[['services', 'Услуги'], ['about', 'Обо мне'], ['manicure-gallery', 'Работы'], ['contact', 'Запись']].map(([id, label]) =>
          enabledSections.some((section) => section.id === id) && <a href={`#${id}`} key={id}>{label}</a>)}
      </nav>
      <a className="manicure-header-phone" href={phoneHref(content.phone)}><Phone size={15} />{content.phone}</a>
    </header>

    <main className="manicure-main">
      {enabledSections.map((section, index) => {
        if (section.id === 'hero') return <section className="mn-hero" id={section.id} key={section.id} data-enter>
          <div className="mn-hero-copy"><span className="mn-kicker"><i />{section.eyebrow}</span><h1>{section.title}<br /><em>{section.subtitle}</em></h1><p>{section.body}</p><a className="mn-button mn-button-pink" href={bookingHref}>{section.ctaLabel}<ArrowRight size={17} /></a><a className="mn-hero-link" href="#manicure-benefits">Узнать о подходе <ArrowDown size={15} /></a></div>
          <div className="mn-hero-photo"><img src={section.imageUrl} alt="Мастер аккуратно выполняет маникюр" /><span className="mn-photo-note">Аккуратность<br />в каждом движении</span><span className="mn-photo-orbit" aria-hidden="true" /></div>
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
          <div className="mn-service-grid">{section.items.map((item, itemIndex) => {
            const Icon = serviceIcons[itemIndex % serviceIcons.length]
            return <article className="mn-service-card" key={`${section.id}-${itemIndex}`} style={{ animationDelay: `${itemIndex * 90}ms` }}>
              <span className="mn-service-num">0{itemIndex + 1}</span><span className="mn-service-icon"><Icon size={22} strokeWidth={1.6} /></span><h3>{item.title}</h3><p>{item.text}</p><button type="button" onClick={() => selectService(item.title)}>Выбрать услугу <ArrowUpRight size={15} /></button>
            </article>
          })}</div>
          <div className="mn-price-note"><p>Точная стоимость зависит от длины, состояния ногтей и сложности дизайна. Обсудим её до начала процедуры.</p><a className="mn-button mn-button-outline" href={bookingHref}>{section.ctaLabel}<ArrowRight size={16} /></a></div>
        </section>

        if (section.id === 'about') return <section className="mn-about" id={section.id} key={section.id}>
          <div className="mn-about-photo"><img src={section.imageUrl} alt="Нежный розовый дизайн маникюра" /><span>01 / МОЯ ФИЛОСОФИЯ</span></div>
          <div className="mn-about-copy"><span className="mn-kicker">{section.eyebrow}</span><h2>{section.title}<br /><em>{section.subtitle}</em></h2><p>{section.body}</p><div className="mn-about-facts"><div><strong>{content.years}<small>+</small></strong><span>лет в профессии</span></div><div><strong>1:1</strong><span>внимание каждому гостю</span></div><div><strong>90</strong><span>минут на маникюр</span></div></div><a className="mn-text-link" href={bookingHref}>{section.ctaLabel}<ArrowRight size={17} /></a></div>
        </section>

        if (section.id === 'manicure-reviews') return <section className="mn-review" id={section.id} key={section.id}>
          <div className="mn-review-image"><img src={section.imageUrl} alt="Маникюр в мягких розовых тонах" /></div><div className="mn-review-copy"><span className="mn-kicker">{section.eyebrow}</span><span className="mn-review-note"><Star size={15} /> НАСТОЯЩИЕ ВПЕЧАТЛЕНИЯ ПОСЛЕ ВИЗИТА</span><h2>{section.title}<br /><em>{section.subtitle}</em></h2><p>{section.body}</p>{section.items.map((item, itemIndex) => <div className="mn-review-prompt" key={`${section.id}-${itemIndex}`}><strong>{item.title}</strong><span>{item.text}</span></div>)}<a className="mn-button mn-button-pink" href={bookingHref}>{section.ctaLabel}<ArrowRight size={17} /></a></div>
        </section>

        if (section.id === 'manicure-gallery') return <section className="mn-gallery" id={section.id} key={section.id}>
          <div className="mn-gallery-heading"><div><span className="mn-kicker">{section.eyebrow}</span><h2>{section.title}<br /><em>{section.subtitle}</em></h2></div><p>{section.body}</p></div>
          <div className="mn-gallery-grid">{section.items.map((item, itemIndex) => <a className={`mn-gallery-tile mn-gallery-${itemIndex + 1}`} key={`${section.id}-${itemIndex}`} href={bookingHref} aria-label={`Записаться на дизайн: ${item.title}`}><img src={item.imageUrl || galleryFallbacks[itemIndex % galleryFallbacks.length]} alt={item.title} loading="lazy" /><span><strong>{item.title}</strong><ArrowUpRight size={17} /></span></a>)}</div>
          <a className="mn-gallery-cta" href={bookingHref}>{section.ctaLabel}<ArrowRight size={16} /></a>
        </section>

        if (section.id === 'manicure-offer') return <section className="mn-marquee" id={section.id} key={section.id}>
          <button className="mn-marquee-pause" type="button" onClick={() => setTickerPaused((value) => !value)} aria-label={tickerPaused ? 'Продолжить бегущую строку' : 'Приостановить бегущую строку'}>{tickerPaused ? 'Продолжить' : 'Пауза'}</button>
          <div className={`mn-marquee-track ${tickerPaused ? 'is-paused' : ''}`} aria-label={`${section.title} ${section.body}`}>{Array.from({ length: 4 }, (_, copy) => <span className="mn-marquee-copy" key={copy} aria-hidden={copy > 0}>{section.eyebrow}<b>✳</b>{section.title}<b>♥</b>{section.subtitle}<b>✳</b></span>)}</div>
          <a className="mn-marquee-cta" href={bookingHref}>{section.ctaLabel}<ArrowRight size={15} /></a>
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
          <form className="mn-booking-form" onSubmit={submitBooking}><span>ФОРМА ЗАПИСИ</span><h3>Подберём удобное время</h3><label>Дата визита<input type="date" required min={moscowToday()} value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value, time: '' })} /></label><label>Время<select required disabled={!form.date || availabilityState !== 'ready'} value={form.time} onChange={(event) => setForm({ ...form, time: event.target.value })}><option value="">{!form.date ? 'Сначала выберите дату' : availabilityState === 'loading' ? 'Проверяем время…' : availabilityState === 'error' ? 'Расписание временно недоступно' : 'Выберите время'}</option>{availableTimes.map((time) => <option key={time} value={time} disabled={bookedTimes.includes(time)}>{time}{bookedTimes.includes(time) ? ' — бронь подтверждена' : ''}</option>)}</select></label>{bookedTimes.includes(form.time) && <p className="mn-form-message">На это время бронь уже подтверждена для другого человека. Выберите другой слот.</p>}<label>Услуга<select required value={form.service} onChange={(event) => setForm({ ...form, service: event.target.value })}><option value="">Выберите услугу</option>{services.map((service) => <option key={service.id} value={service.id}>{service.title} · {new Intl.NumberFormat('ru-RU').format(service.price)} ₽</option>)}</select></label>{services.length === 0 && <p className="mn-form-message">Услуги пока не добавлены. Мастер скоро откроет запись.</p>}<label>Ваше имя<input autoComplete="name" required minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Как к вам обращаться" /></label><label>Номер телефона<input autoComplete="tel" required type="tel" inputMode="tel" pattern="\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}" maxLength={18} value={form.phone} onChange={(event) => setForm({ ...form, phone: formatPhone(event.target.value) })} placeholder="+7 (___) ___-__-__" /></label><label>Telegram username (необязательно)<input type="text" autoComplete="off" maxLength={33} pattern="@?[A-Za-z0-9_]{5,32}" placeholder="@username" value={form.telegramUsername} onChange={(event) => setForm({ ...form, telegramUsername: event.target.value })} /></label><label>Пожелания<textarea rows={3} maxLength={2000} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} placeholder="Пожелания к визиту или дизайну" /></label><label className="mn-consent"><input required type="checkbox" checked={form.consent} onChange={(event) => setForm({ ...form, consent: event.target.checked })} /><span>Согласна на обработку персональных данных для ответа на обращение.</span></label><button className="mn-button mn-button-pink" disabled={formState === 'sending' || services.length === 0 || availabilityState === 'error'}>{formState === 'sending' ? 'Отправляем…' : section.ctaLabel}<ArrowRight size={17} /></button></form>
        </section>

        if (section.type === 'custom') return <section className="mn-extra" id={section.id} key={section.id} style={{ order: index }}><div><span className="mn-kicker">{section.eyebrow}</span><h2>{section.title} {section.subtitle && <em>{section.subtitle}</em>}</h2><p>{section.body}</p></div>{section.imageUrl && <img src={section.imageUrl} alt="" />}{section.items.map((item, itemIndex) => <article key={`${section.id}-${itemIndex}`}><strong>{item.title}</strong><p>{item.text}</p></article>)}</section>
        return null
      })}
    </main>

    <footer className="mn-footer">
      <div className="mn-footer-top"><div><span className="mn-kicker">БУДУ РАДА ВАС ВИДЕТЬ</span><h2>{content.brandName}</h2><p>{content.tagline}</p></div><div className="mn-footer-contact"><a href={phoneHref(content.phone)}><Phone size={16} />{content.phone}</a><span><MapPin size={16} />{content.city}</span><a href={content.telegramUrl} target="_blank" rel="noreferrer"><MessageCircle size={16} />Telegram</a></div></div>
      <div className="mn-map-wrap"><iframe title={`Яндекс Карты: ${content.city}`} src={`https://yandex.ru/map-widget/v1/?text=${encodeURIComponent(content.city)}&z=15&lang=ru_RU`} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" /><a href={`https://yandex.ru/maps/?text=${encodeURIComponent(content.city)}`} target="_blank" rel="noreferrer">Открыть адрес в Яндекс Картах <ArrowUpRight size={15} /></a></div>
      <div className="mn-footer-bottom"><span>© {new Date().getFullYear()} {content.brandName}</span><span>Сайт мастера маникюра · {content.city}</span></div>
    </footer>
  </div>
}
