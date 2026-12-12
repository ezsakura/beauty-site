import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, BarChart3, CalendarDays, Check, ChevronDown, ClipboardList, Copy,
  AlertTriangle, FileImage, FileText, Heart, HelpCircle, Info, LayoutDashboard, LoaderCircle, LogOut, Menu, Pencil, Plus, Search, ShieldCheck,
  Scissors, Sparkles, Star, ToggleLeft, ToggleRight, Trash2, Volume2, VolumeX, Wrench, X,
} from 'lucide-react'
import LandingBuilder from './LandingBuilder'
import FinanceSection, { type FinanceExpense, type FinanceReport } from './FinanceSection'
import SetupWizard from './SetupWizard'
import type { LandingPageDraft } from './landingTypes'
import { NotificationViewport, notify } from './notifications'

type View = 'leads' | 'reviews' | 'projects' | 'news' | 'workTypes' | 'manicureServices' | 'clients' | 'schedule' | 'siteSettings' | 'finance' | 'builder' | 'blockedContacts'
type Status = 'NEW' | 'IN_WORK' | 'REJECTED' | 'COMPLETED'
type CompletedWork = { title: string; description: string; location: string; duration: string; imageUrl: string; price?: number | null }
type Lead = { id: string; name: string; phone: string; telegramUsername: string | null; maxUsername?: string | null; service: string; quantity: number | null; unit: string | null; estimate: number | null; appointmentSlot: string | null; durationMinutes?: number | null; message: string; status: Status; createdAt: string; totalPrice?: string | number | null; priceChangeReason?: string | null; discountPercent?: number; discountReason?: string | null; promoFirstVisit?: boolean; bookingStatus?: string; completedProject: CompletedWork | null }
type ReviewStatus = 'PENDING' | 'APPROVED' | 'REJECTED'
type Review = { id: string; name: string; body: string; service: string | null; visitAt: string | null; rating: number; status: ReviewStatus; createdAt: string }
type Project = { id: string; title: string; category: string; location: string; area: number | null; price?: number | null; imageUrl: string; description: string; duration: string | null; sortOrder: number; isPublished: boolean }
type NewsPost = { id: string; title: string; summary: string; body: string; imageUrl: string | null; publishedAt: string; isPublished: boolean }
type WorkType = { id: string; title: string; unit: string; pricePerUnit: number; sortOrder: number; enabled: boolean }
type ManicureService = { id: string; title: string; description: string; price: number; durationMinutes: number; isAddon: boolean; sortOrder: number; enabled: boolean }
type ManualLeadDraft = { date: string; time: string }
type Summary = Record<Status, number> & { total: number; pendingReviews?: number }
type ClientAlias = { name: string; count: number; latestAt: string }
type Client = { id: string; sourceIds?: string[]; name: string; phone: string | null; telegramUsername?: string | null; maxUsername?: string | null; notes: string; totalSpent: string | number; lastVisitDate: string | null; leads: Lead[]; phoneAliases: ClientAlias[]; usernameAliases: ClientAlias[]; maxAliases?: ClientAlias[] }
type WorkingHour = { weekday: number; openTime: string; closeTime: string; enabled: boolean }
type BlockedSlot = { id: string; startsAt: string; endsAt: string; reason: string | null }
type BlockedContact = { id: string; kind: 'phone' | 'telegram'; value: string; createdAt: string }
type NotificationChannel = 'telegram' | 'max'
type SiteSettings = { templateName: string; themeConfig: { primaryColor?: string; font?: string }; nicheSettings: { specialistTitle?: string; retentionDays?: number; slotStepMinutes?: number; currency?: string; addressInfo?: string }; telegramBotToken?: string | null; telegramAdminChatId?: string | null; maxBotToken?: string | null; maxBotUsername?: string | null; maxAdminUserId?: string | null }

const statusNames: Record<Status, string> = { NEW: 'Новая', IN_WORK: 'В работе', REJECTED: 'Отклонена', COMPLETED: 'Завершена' }
const onboardingStorageKey = 'beauty-admin-onboarding-v1'
const leadsPageSize = 5
function clientBlockIdentifiers(client: Client) {
  const phones = new Set([client.phone, ...client.leads.map((lead) => lead.phone)].map((value) => {
    const digits = (value ?? '').replace(/\D/g, '')
    return digits.length === 10 ? `+7${digits}` : digits.length === 11 && digits.startsWith('8') ? `+7${digits.slice(1)}` : digits ? `+${digits}` : ''
  }).filter(Boolean))
  const usernames = new Set([client.telegramUsername, ...client.leads.map((lead) => lead.telegramUsername)].map((value) => (value ?? '').normalize('NFKC').trim().replace(/^@+/, '').toLowerCase()).filter(Boolean))
  return [...[...phones].map((value) => ({ kind: 'phone' as const, value })), ...[...usernames].map((value) => ({ kind: 'telegram' as const, value }))]
}
function matchingClientBlocks(client: Client, blockedContacts: BlockedContact[]) {
  const identifiers = new Set(clientBlockIdentifiers(client).map(({ kind, value }) => `${kind}:${value}`))
  return blockedContacts.filter((contact) => identifiers.has(`${contact.kind}:${contact.kind === 'phone' ? contact.value.replace(/\D/g, '').replace(/^8(?=\d{10}$)/, '7').replace(/^(\d{10})$/, '7$1').replace(/^/, '+') : contact.value.normalize('NFKC').trim().replace(/^@+/, '').toLowerCase()}`))
}
const onboardingSteps: Array<{ view: View; selector: string; title: string; description: string }> = [
  { view: 'builder', selector: '#onboarding-brand-name', title: 'Представьтесь клиентам', description: 'Укажите имя мастера или название студии. Оно появится в шапке сайта и поможет клиентам узнать вас.' },
  { view: 'manicureServices', selector: '#onboarding-services-panel', title: 'Настройте услуги', description: 'Добавьте услуги, длительность и стоимость — на их основе клиенты выбирают время записи.' },
  { view: 'schedule', selector: '#onboarding-schedule-panel', title: 'Задайте рабочие часы', description: 'Открытые дни и интервалы определяют, какие свободные слоты увидят клиенты.' },
  { view: 'siteSettings', selector: '#onboarding-telegram-token', title: 'Настройте ботов', description: 'Укажите токен Telegram, MAX или обоих ботов. Подключение Telegram администратора обязательно: без него не будут работать уведомления и восстановление доступа.' },
  { view: 'siteSettings', selector: '#onboarding-notification-channels', title: 'Подключите Telegram администратора', description: 'Откройте личный чат с ботом по ссылке и нажмите «Старт». Telegram обязателен для получения уведомлений и ссылки восстановления пароля; MAX можно подключить дополнительно.' },
]

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const headers = new Headers(init?.headers)
  if (!(init?.body instanceof FormData) && init?.body !== undefined) headers.set('Content-Type', 'application/json')
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers.set('X-Requested-With', 'XMLHttpRequest')
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', cache: 'no-store', ...init, headers })
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error ?? 'Не удалось выполнить запрос')
  return data as T
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function formatAppointment(value: string) {
  const [date, time] = value.split('T')
  return new Date(`${date}T${time}:00+03:00`).toLocaleString('ru-RU', { day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' })
}

function formatBlockedSlot(value: string) {
  return new Date(value).toLocaleString('ru-RU', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' })
}

function moscowDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

function shiftDateKey(value: string, days: number) {
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + days))
  return date.toISOString().slice(0, 10)
}

function formatDayStrip(value: string) {
  const date = new Date(`${value}T12:00:00+03:00`)
  return {
    weekday: new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'Europe/Moscow' }).format(date).replace('.', ''),
    date: new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'Europe/Moscow' }).format(date).replace('.', ''),
  }
}

function App() {
  const [session, setSession] = useState<'checking' | 'signed' | 'guest' | 'setup' | 'passwordReset'>('checking')
  const [view, setView] = useState<View>('leads')
  const [menuOpen, setMenuOpen] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [passwordResetToken, setPasswordResetToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const audioContextRef = useRef<AudioContext | null>(null)
  const lastSeenLeadIdsRef = useRef<Set<string> | null>(null)
  const [leads, setLeads] = useState<Lead[]>([])
  const [reviews, setReviews] = useState<Review[]>([])
  const [reviewPendingCount, setReviewPendingCount] = useState(0)
  const [projects, setProjects] = useState<Project[]>([])
  const [news, setNews] = useState<NewsPost[]>([])
  const [workTypes, setWorkTypes] = useState<WorkType[]>([])
  const [manicureServices, setManicureServices] = useState<ManicureService[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [selectedClient, setSelectedClient] = useState<Client | null>(null)
  const [workingHours, setWorkingHours] = useState<WorkingHour[]>([])
  const [blockedSlots, setBlockedSlots] = useState<BlockedSlot[]>([])
  const [blockedContacts, setBlockedContacts] = useState<BlockedContact[]>([])
  const [blockedContactKind, setBlockedContactKind] = useState<'phone' | 'telegram'>('phone')
  const [blockedContactValue, setBlockedContactValue] = useState('')
  const [blockedContactSaving, setBlockedContactSaving] = useState(false)
  const [blockingClientId, setBlockingClientId] = useState<string | null>(null)
  const [openingBlockedSlotId, setOpeningBlockedSlotId] = useState<string | null>(null)
  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null)
  const [siteSettingsWarningOpen, setSiteSettingsWarningOpen] = useState(false)
  const [botTokenDraft, setBotTokenDraft] = useState('')
  const [maxBotTokenDraft, setMaxBotTokenDraft] = useState('')
  const [connectionModal, setConnectionModal] = useState<{ channel: NotificationChannel; url: string; expiresAt: string } | null>(null)
  const [creatingConnection, setCreatingConnection] = useState<NotificationChannel | null>(null)
  const [pendingChannels, setPendingChannels] = useState<Set<NotificationChannel>>(() => new Set())
  const pendingChannelTimers = useRef(new Map<NotificationChannel, number>())
  const [disconnectingChannel, setDisconnectingChannel] = useState<NotificationChannel | null>(null)
  const [landing, setLanding] = useState<LandingPageDraft | null>(null)
  const [onboardingStep, setOnboardingStep] = useState<number | null>(null)
  const [spotlightRect, setSpotlightRect] = useState<{ top: number; left: number; width: number; height: number } | null>(null)
  const [popoverPosition, setPopoverPosition] = useState<{ top: number; left: number } | null>(null)
  const templateId = landing?.settings.templateId ?? 'manicure'
  const templateTabName = landing?.settings.brandName ?? (templateId === 'manicure' ? 'Мастер маникюра' : 'Ресницы и брови')
  const loadFinanceReport = useCallback((month: number, year: number) => request<FinanceReport>(`/admin/finance?${new URLSearchParams({ month: String(month), year: String(year) })}`), [])
  const loadExpenses = useCallback((month: number, year: number) => request<FinanceExpense[]>(`/admin/expenses?${new URLSearchParams({ month: String(month), year: String(year) })}`), [])
  const createExpense = useCallback((expense: { amount: number; category: string; description: string; date: string }) => request<FinanceExpense>('/admin/expenses', { method: 'POST', body: JSON.stringify(expense) }), [])
  const deleteExpense = useCallback((id: string) => request<void>(`/admin/expenses/${encodeURIComponent(id)}`, { method: 'DELETE' }), [])

  function setNotice(message: string) {
    if (!message) return
    const isError = /не удалось|ошиб|недоступ|недопуст|истек|проверь|выберите|укажите|требуется|добавьте|нельзя|не прош|не найден|запрещ|невер|обновите|попробуйте|уже заня/i.test(message)
    notify(message, isError ? 'error' : 'success')
  }

  const unlockSound = useCallback(() => {
    if (!audioContextRef.current && typeof window !== 'undefined' && window.AudioContext) audioContextRef.current = new AudioContext()
    const context = audioContextRef.current
    if (context?.state === 'suspended') void context.resume().catch(() => undefined)
  }, [])

  const playNewLeadSound = useCallback(() => {
    if (!soundEnabled) return
    unlockSound()
    const context = audioContextRef.current
    if (!context || context.state !== 'running') return
    const startAt = context.currentTime
    ;[660, 880].forEach((frequency, index) => {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      const start = startAt + index * 0.14
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(frequency, start)
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.035, start + 0.018)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2)
      oscillator.connect(gain)
      gain.connect(context.destination)
      oscillator.start(start)
      oscillator.stop(start + 0.21)
    })
  }, [soundEnabled, unlockSound])

  useEffect(() => {
    document.title = `${templateTabName} — панель управления`
  }, [templateTabName])
  useEffect(() => () => { void audioContextRef.current?.close() }, [])
  useEffect(() => () => {
    pendingChannelTimers.current.forEach((timer) => window.clearTimeout(timer))
    pendingChannelTimers.current.clear()
  }, [])
  const [summary, setSummary] = useState<Summary>({ total: 0, NEW: 0, IN_WORK: 0, REJECTED: 0, COMPLETED: 0 })
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [leadsMode, setLeadsMode] = useState<'calendar' | 'list'>('calendar')
  const [calendarDate, setCalendarDate] = useState(() => moscowDateKey())
  const [calendarStripStart, setCalendarStripStart] = useState(() => shiftDateKey(moscowDateKey(), -30))
  const [calendarDaysLoaded, setCalendarDaysLoaded] = useState(72)
  const [calendarIsDragging, setCalendarIsDragging] = useState(false)
  const calendarStripRef = useRef<HTMLDivElement | null>(null)
  const calendarStripReadyRef = useRef(false)
  const calendarDragRef = useRef<{ pointerId: number; startX: number; startScrollLeft: number; dragging: boolean } | null>(null)
  const suppressCalendarClickRef = useRef(false)
  const suppressCalendarClickTimeoutRef = useRef<number | null>(null)
  const pendingCalendarPrependRef = useRef<{ scrollLeft: number; scrollWidth: number } | null>(null)
  const [reviewStatusFilter, setReviewStatusFilter] = useState<ReviewStatus | 'ALL'>('PENDING')
  const [search, setSearch] = useState('')
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null)
  const [manualLeadDraft, setManualLeadDraft] = useState<ManualLeadDraft | null>(null)
  const [completionLead, setCompletionLead] = useState<Lead | null>(null)
  const [projectEditor, setProjectEditor] = useState<Project | null | false>(false)
  const [newsEditor, setNewsEditor] = useState<NewsPost | null | false>(false)
  const [workTypeEditor, setWorkTypeEditor] = useState<WorkType | null | false>(false)
  const [manicureServiceEditor, setManicureServiceEditor] = useState<ManicureService | null | false>(false)
  const [clientEditor, setClientEditor] = useState(false)

  useEffect(() => {
    const resetToken = new URLSearchParams(window.location.hash.slice(1)).get('password-reset')
    if (resetToken) {
      setPasswordResetToken(resetToken)
      setSession('passwordReset')
      return
    }
    request<{ setupRequired: boolean }>('/setup/status').then((status) => {
      if (status.setupRequired) setSession('setup')
      else request('/admin/session').then(() => setSession('signed')).catch(() => setSession('guest'))
    }).catch(() => setSession('guest'))
  }, [])

  useEffect(() => {
    if (session !== 'signed') return
    request<LandingPageDraft>('/admin/landing').then(setLanding).catch((error) => setNotice(error instanceof Error ? error.message : 'Не удалось загрузить шаблон'))
  }, [session])

  useEffect(() => {
    if (session !== 'signed' || window.localStorage.getItem(onboardingStorageKey)) return
    window.localStorage.setItem(onboardingStorageKey, 'shown')
    setOnboardingStep(0)
  }, [session])

  useEffect(() => {
    if (onboardingStep === null) { setSpotlightRect(null); setPopoverPosition(null); return }
    const step = onboardingSteps[onboardingStep]
    if (!step) return
    if (view !== step.view) { setView(step.view); return }
    let stopped = false
    let observer: ResizeObserver | undefined
    let retryTimer: number | undefined
    let frame = 0
    const updatePosition = (element: Element) => {
      const rect = element.getBoundingClientRect()
      if (!rect.width || !rect.height) return false
      setSpotlightRect({ top: rect.top - 7, left: rect.left - 7, width: rect.width + 14, height: rect.height + 14 })
      const cardWidth = Math.min(360, window.innerWidth - 32)
      const left = Math.max(16, Math.min(rect.left, window.innerWidth - cardWidth - 16))
      const below = rect.bottom + 18
      const top = below + 230 < window.innerHeight ? below : Math.max(16, rect.top - 238)
      setPopoverPosition({ top, left })
      return true
    }
    const attach = () => {
      if (stopped) return
      const element = document.querySelector(step.selector)
      if (!element || !updatePosition(element)) { retryTimer = window.setTimeout(attach, 100); return }
      element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
      frame = window.requestAnimationFrame(() => { if (!stopped) updatePosition(element) })
      observer = new ResizeObserver(() => updatePosition(element))
      observer.observe(element)
      window.addEventListener('resize', onViewportChange)
      window.addEventListener('scroll', onViewportChange, true)
    }
    const onViewportChange = () => {
      const element = document.querySelector(step.selector)
      if (element) updatePosition(element)
    }
    attach()
    return () => {
      stopped = true
      observer?.disconnect()
      if (retryTimer) window.clearTimeout(retryTimer)
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [onboardingStep, view, landing])

  useEffect(() => {
    if (onboardingStep === null) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finishOnboarding()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onboardingStep])

  useEffect(() => {
    if (!pendingChannels.size || session !== 'signed') return
    let stopped = false
    let inFlight = false
    const refreshConnection = async () => {
      if (stopped || inFlight) return
      inFlight = true
      try {
        const fresh = await request<SiteSettings>('/admin/site')
        if (stopped) return
        setSiteSettings(fresh)
        const connected: Record<NotificationChannel, boolean> = { telegram: Boolean(fresh.telegramAdminChatId), max: Boolean(fresh.maxAdminUserId) }
        const newlyConnected = [...pendingChannels].filter((channel) => connected[channel])
        newlyConnected.forEach((channel) => {
          const timer = pendingChannelTimers.current.get(channel)
          if (timer !== undefined) window.clearTimeout(timer)
          pendingChannelTimers.current.delete(channel)
        })
        if (newlyConnected.length) {
          setPendingChannels((current) => new Set([...current].filter((channel) => !connected[channel])))
          setNotice(`Подключено: ${newlyConnected.map((channel) => channel === 'telegram' ? 'Telegram' : 'MAX').join(' и ')}. Уведомления будут приходить в эти каналы.`)
        }
      } catch { /* retry while a notification channel is opening */ }
      finally { inFlight = false }
    }
    void refreshConnection()
    const timer = window.setInterval(() => void refreshConnection(), 2500)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [pendingChannels, session])

  useEffect(() => {
    if (session !== 'signed' || !soundEnabled) return
    const unlock = () => unlockSound()
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [session, soundEnabled, unlockSound])

  useEffect(() => {
    if (session !== 'signed') return
    let stopped = false
    let inFlight = false
    const poll = async () => {
      if (stopped || inFlight) return
      inFlight = true
      try {
        const result = await request<{ items: Lead[] }>(`/admin/leads?${new URLSearchParams({ page: '1', pageSize: '50', status: 'NEW' })}`)
        if (stopped) return
        const currentIds = new Set(result.items.map((lead) => lead.id))
        if (lastSeenLeadIdsRef.current) {
          const incoming = result.items.filter((lead) => !lastSeenLeadIdsRef.current?.has(lead.id))
          if (incoming.length) {
            notify(incoming.length === 1 ? `Новая заявка от ${incoming[0].name}` : `Новых заявок: ${incoming.length}`, 'info')
            playNewLeadSound()
            const params = new URLSearchParams({ page: String(page), pageSize: String(leadsMode === 'calendar' ? 50 : leadsPageSize) })
            if (statusFilter !== 'ALL') params.set('status', statusFilter)
            if (search.trim()) params.set('q', search.trim())
            const [counts, list] = await Promise.all([
              request<Summary>('/admin/summary'),
              view === 'leads' ? request<{ items: Lead[]; total: number }>(`/admin/leads?${params}`) : Promise.resolve(null),
            ])
            if (!stopped) {
              setSummary(counts)
              setReviewPendingCount(counts.pendingReviews ?? 0)
              if (list) { setLeads(list.items); setTotal(list.total) }
            }
          }
        }
        lastSeenLeadIdsRef.current = currentIds
      } catch {
        // The regular data loader reports errors; polling stays quiet while offline.
      } finally {
        inFlight = false
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 20_000)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [session, templateId, view, page, statusFilter, search, leadsMode, playNewLeadSound])

  const loadData = useCallback(async () => {
    if (session !== 'signed') return
    if (view === 'finance') return
    setBusy(true)
    setNotice('')
    try {
      if (view === 'leads') {
        const pageSize = leadsMode === 'calendar' ? 50 : leadsPageSize
        const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
        if (statusFilter !== 'ALL') params.set('status', statusFilter)
        if (search.trim()) params.set('q', search.trim())
        const [result, counts] = await Promise.all([
          request<{ items: Lead[]; total: number }>(`/admin/leads?${params}`),
          request<Summary>('/admin/summary'),
        ])
        setLeads(result.items)
        setTotal(result.total)
        setPage((current) => Math.min(current, Math.max(1, Math.ceil(result.total / pageSize))))
        setSummary(counts)
        setReviewPendingCount(counts.pendingReviews ?? 0)
      } else if (view === 'projects') {
        setProjects(await request<Project[]>('/admin/projects'))
      } else if (view === 'reviews') {
        const params = new URLSearchParams({ status: reviewStatusFilter })
        const result = await request<{ items: Review[]; pendingCount: number }>(`/admin/reviews?${params}`)
        setReviews(result.items)
        setReviewPendingCount(result.pendingCount)
      } else if (view === 'news') {
        setNews(await request<NewsPost[]>('/admin/news'))
      } else if (view === 'workTypes') {
        setWorkTypes(await request<WorkType[]>('/admin/work-types'))
      } else if (view === 'manicureServices') {
        setManicureServices(await request<ManicureService[]>('/admin/manicure-services'))
      } else if (view === 'clients') {
        const params = new URLSearchParams()
        if (search.trim()) params.set('q', search.trim())
        const [clientRows, blockRows] = await Promise.all([
          request<Client[]>(`/admin/clients?${params}`),
          request<BlockedContact[]>('/admin/blocked-contacts'),
        ])
        setClients(clientRows)
        setBlockedContacts(blockRows)
      } else if (view === 'schedule') {
        const [hours, blocks] = await Promise.all([
          request<WorkingHour[]>('/admin/working-hours'),
          request<BlockedSlot[]>('/admin/blocked-slots'),
        ])
        setWorkingHours(hours)
        setBlockedSlots(blocks)
      } else if (view === 'blockedContacts') {
        const [blockRows, clientRows] = await Promise.all([
          request<BlockedContact[]>('/admin/blocked-contacts'),
          request<Client[]>('/admin/clients'),
        ])
        setBlockedContacts(blockRows)
        setClients(clientRows)
      } else if (view === 'siteSettings') {
        setSiteSettings(await request<SiteSettings>('/admin/site'))
      } else {
        setLanding(await request<LandingPageDraft>('/admin/landing'))
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Ошибка загрузки данных')
    } finally { setBusy(false) }
  }, [session, view, statusFilter, reviewStatusFilter, search, page, templateId, leadsMode])

  useEffect(() => {
    setLeads([])
    setTotal(0)
    setPage(1)
    setSelectedLead(null)
    setCompletionLead(null)
    setSummary({ total: 0, NEW: 0, IN_WORK: 0, REJECTED: 0, COMPLETED: 0 })
  }, [templateId])

  useEffect(() => { void loadData() }, [loadData])

  useEffect(() => {
    const selectedDay = calendarStripRef.current?.querySelector<HTMLElement>(`[data-calendar-day="${calendarDate}"]`)
    const strip = calendarStripRef.current
    if (!selectedDay || !strip) return
    const behavior = calendarStripReadyRef.current ? 'smooth' : 'auto'
    if (window.matchMedia('(max-width: 720px)').matches) {
      const stripRect = strip.getBoundingClientRect()
      const dayRect = selectedDay.getBoundingClientRect()
      strip.scrollTo({ left: strip.scrollLeft + dayRect.left - stripRect.left - (strip.clientWidth - selectedDay.offsetWidth) / 2, behavior })
    } else {
      selectedDay.scrollIntoView({ behavior, block: 'nearest', inline: 'nearest' })
    }
    calendarStripReadyRef.current = true
  }, [calendarDate, session, view, leadsMode])

  useLayoutEffect(() => {
    const pending = pendingCalendarPrependRef.current
    const strip = calendarStripRef.current
    if (!pending || !strip) return
    strip.scrollLeft = pending.scrollLeft + strip.scrollWidth - pending.scrollWidth
    pendingCalendarPrependRef.current = null
  }, [calendarStripStart, calendarDaysLoaded])

  function selectCalendarDate(nextDate: string) {
    const first = calendarStripStart
    const last = shiftDateKey(first, calendarDaysLoaded - 1)
    if (nextDate < first || nextDate > last) setCalendarStripStart(shiftDateKey(nextDate, -3))
    setCalendarDate(nextDate)
  }

  function navigateCalendarWeek(offset: number) {
    selectCalendarDate(shiftDateKey(calendarDate, offset))
  }

  useEffect(() => {
    document.body.classList.toggle('has-open-menu', menuOpen && window.matchMedia('(max-width: 720px)').matches)
    return () => document.body.classList.remove('has-open-menu')
  }, [menuOpen])

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    unlockSound()
    setBusy(true)
    try {
      await request('/admin/login', { method: 'POST', body: JSON.stringify({ username, password }) })
      setPassword('')
      setSession('signed')
    } catch (error) { notify(error instanceof Error ? error.message : 'Не удалось войти', 'error') }
    finally { setBusy(false) }
  }

  async function requestPasswordReset() {
    if (!username.trim()) {
      notify('Сначала введите логин администратора.', 'error')
      return
    }
    setBusy(true)
    try {
      await request('/admin/password-reset/request', { method: 'POST', body: JSON.stringify({ username: username.trim() }) })
      notify('Если логин существует и Telegram подключён, ссылка отправлена администратору в Telegram.', 'success')
    } catch (error) { notify(error instanceof Error ? error.message : 'Не удалось отправить ссылку для сброса пароля', 'error') }
    finally { setBusy(false) }
  }

  async function completePasswordReset(values: { token: string; password: string; username?: string }) {
    const result = await request<{ username: string }>('/admin/password-reset/complete', { method: 'POST', body: JSON.stringify(values) })
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
    setPasswordResetToken('')
    setUsername(result.username)
    setPassword('')
    setSession('guest')
    notify('Данные обновлены. Теперь войдите в панель.', 'success')
  }

  const createSetupTelegramLink = useCallback((telegramBotToken: string) => {
    const setupToken = new URLSearchParams(window.location.hash.slice(1)).get('setup')
    return request<{ connectionUrl: string; expiresAt: string }>('/setup/telegram-link', {
      method: 'POST',
      headers: setupToken ? { 'X-Setup-Token': setupToken } : undefined,
      body: JSON.stringify({ telegramBotToken }),
    })
  }, [])

  const checkSetupTelegram = useCallback(async () => {
    const setupToken = new URLSearchParams(window.location.hash.slice(1)).get('setup')
    return request<{ connected: boolean; botTokenConfigured: boolean }>('/setup/telegram-status', {
      method: 'POST',
      headers: setupToken ? { 'X-Setup-Token': setupToken } : undefined,
    })
  }, [])

  async function finishSetup(values: { templateId: 'manicure' | 'brows'; username: string; password: string; telegramBotToken: string; maxBotToken: string; studioName: string; addressInfo: string; retentionDays: number }) {
    const setupToken = new URLSearchParams(window.location.hash.slice(1)).get('setup')
    await request('/setup', { method: 'POST', headers: setupToken ? { 'X-Setup-Token': setupToken } : undefined, body: JSON.stringify(values) })
    await request('/admin/login', { method: 'POST', body: JSON.stringify({ username: values.username, password: values.password }) })
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
    setUsername(values.username)
    setSession('signed')
    void request<SiteSettings>('/admin/site')
      .then(setSiteSettings)
      .catch((error) => notify(error instanceof Error ? `Настройка завершена, но не удалось загрузить ссылку Telegram: ${error.message}` : 'Настройка завершена, но не удалось загрузить ссылку Telegram', 'error'))
  }

  function finishOnboarding() {
    window.localStorage.setItem(onboardingStorageKey, 'completed')
    setOnboardingStep(null)
  }

  function startOnboarding() {
    const firstStep = onboardingSteps[0]
    if (firstStep) setView(firstStep.view)
    setOnboardingStep(0)
  }

  function beginChannelConnection(channel: NotificationChannel, expiresAt: string) {
    const expiry = Date.parse(expiresAt)
    if (!Number.isFinite(expiry)) {
      setNotice('Сервер вернул некорректный срок действия ссылки. Создайте новую ссылку.')
      setConnectionModal(null)
      return
    }
    setConnectionModal(null)
    setPendingChannels((current) => new Set(current).add(channel))
    const existingTimer = pendingChannelTimers.current.get(channel)
    if (existingTimer !== undefined) window.clearTimeout(existingTimer)
    const timer = window.setTimeout(() => {
      pendingChannelTimers.current.delete(channel)
      setPendingChannels((current) => new Set([...current].filter((pending) => pending !== channel)))
      setNotice(`Ссылка подключения ${channel === 'telegram' ? 'Telegram' : 'MAX'} истекла. Создайте новую.`)
    }, Math.max(0, expiry - Date.now()))
    pendingChannelTimers.current.set(channel, timer)
  }

  async function createChannelConnection(channel: NotificationChannel) {
    setCreatingConnection(channel)
    try {
      const endpoint = channel === 'telegram'
        ? '/admin/site/notifications/telegram/link'
        : '/admin/site/notifications/max/link'
      const { connectionUrl, expiresAt } = await request<{ connectionUrl: string; expiresAt: string }>(endpoint, { method: 'POST' })
      setConnectionModal({ channel, url: connectionUrl, expiresAt })
    } catch (error) {
      setNotice(error instanceof Error ? error.message : `Не удалось создать ссылку подключения ${channel === 'telegram' ? 'Telegram' : 'MAX'}`)
    } finally {
      setCreatingConnection(null)
    }
  }

  async function disconnectChannel(channel: NotificationChannel) {
    setDisconnectingChannel(channel)
    try {
      await request(`/admin/site/notifications/${channel}`, { method: 'DELETE' })
      const fresh = await request<SiteSettings>('/admin/site')
      setSiteSettings(fresh)
      const timer = pendingChannelTimers.current.get(channel)
      if (timer !== undefined) window.clearTimeout(timer)
      pendingChannelTimers.current.delete(channel)
      setPendingChannels((current) => new Set([...current].filter((pending) => pending !== channel)))
      setNotice(`${channel === 'telegram' ? 'Telegram' : 'MAX'} отключён`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось отключить канал уведомлений')
    } finally {
      setDisconnectingChannel(null)
    }
  }

  function advanceOnboarding(direction: -1 | 1) {
    if (onboardingStep === null) return
    const nextStep = onboardingStep + direction
    if (nextStep < 0) return
    if (nextStep >= onboardingSteps.length) { finishOnboarding(); return }
    const step = onboardingSteps[nextStep]
    if (step) setView(step.view)
    setOnboardingStep(nextStep)
  }

  async function logout() {
    await request('/admin/logout', { method: 'POST' }).catch(() => undefined)
    setSession('guest')
  }

  async function resetSite() {
    const confirmation = window.prompt('Это удалит все заявки, портфолио, новости, типы работ и загруженные изображения, затем восстановит начальные настройки текущего шаблона. Данные нельзя будет восстановить. Логин администратора останется прежним. Для подтверждения введите СБРОСИТЬ:')
    if (confirmation !== 'СБРОСИТЬ') return
    setBusy(true)
    try {
      const fresh = await request<LandingPageDraft>('/admin/reset', { method: 'POST', body: JSON.stringify({ confirmation }) })
      setLanding(fresh)
      setLeads([])
      setProjects([])
      setNews([])
      setWorkTypes([])
      setSummary({ total: 0, NEW: 0, IN_WORK: 0, REJECTED: 0, COMPLETED: 0 })
      setTotal(0)
      setPage(1)
      setView('builder')
      setNotice('Данные сброшены. Восстановлены начальные настройки шаблона; логин администратора сохранен.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Не удалось сбросить данные') }
    finally { setBusy(false) }
  }

  async function changeStatus(lead: Lead, status: Status, completedWork?: CompletedWork) {
    try {
      await request(`/admin/leads/${lead.id}/status`, { method: 'PATCH', body: JSON.stringify({ status, ...(completedWork ? { completedWork } : {}) }) })
      setSelectedLead(null)
      setCompletionLead(null)
      await loadData()
      setNotice(`Статус заявки обновлен: ${statusNames[status].toLowerCase()}`)
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось изменить статус'
      setNotice(message)
      return false
    }
  }

  async function saveManualLead(payload: { name: string; phone: string; serviceIds: string[]; appointmentSlot: string; totalPrice: number; discountPercent: number; status: 'NEW' | 'IN_WORK'; message: string }) {
    const created = await request<Lead>('/admin/leads', { method: 'POST', body: JSON.stringify(payload) })
    const savedDate = payload.appointmentSlot.slice(0, 10)
    setLeadsMode('calendar')
    selectCalendarDate(savedDate)
    setStatusFilter('ALL')
    setSearch('')
    setPage(1)
    setLeads((current) => [created, ...current.filter((lead) => lead.id !== created.id)])
    setTotal((current) => current + 1)
    setSummary((current) => ({ ...current, total: current.total + 1, [created.status]: current[created.status] + 1 }))
    notify(`Запись для ${created.name} создана`, 'success')
    setManualLeadDraft(null)
    try {
      const [result, counts] = await Promise.all([
        request<{ items: Lead[]; total: number }>(`/admin/leads?${new URLSearchParams({ page: '1', pageSize: '50' })}`),
        request<Summary>('/admin/summary'),
      ])
      setLeads(result.items)
      setTotal(result.total)
      setSummary(counts)
    } catch { /* The newly created record is already shown optimistically. */ }
  }

  async function saveLeadPrice(lead: Lead, totalPrice: number, priceChangeReason: string) {
    try {
      const updated = await request<Lead>(`/admin/leads/${lead.id}/price`, { method: 'PATCH', body: JSON.stringify({ totalPrice, priceChangeReason }) })
      setSelectedLead((current) => current?.id === lead.id ? { ...current, ...updated } : current)
      setLeads((current) => current.map((item) => item.id === lead.id ? { ...item, ...updated } : item))
      await loadData()
      setNotice('Стоимость заявки сохранена')
      return true
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось сохранить стоимость')
      return false
    }
  }

  async function moderateReview(review: Review, status: Exclude<ReviewStatus, 'PENDING'>) {
    try {
      await request(`/admin/reviews/${review.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) })
      await loadData()
      setNotice(status === 'APPROVED' ? 'Отзыв опубликован' : 'Отзыв отклонён')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось изменить статус отзыва')
    }
  }

  async function removeReview(review: Review) {
    if (!window.confirm(`Удалить отзыв клиента ${review.name}?`)) return
    try {
      await request(`/admin/reviews/${review.id}`, { method: 'DELETE' })
      await loadData()
      setNotice('Отзыв удалён')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось удалить отзыв')
    }
  }

  async function saveCompletedWork(lead: Lead, completedWork: CompletedWork) {
    try {
      await request(`/admin/leads/${lead.id}/completed-work`, { method: 'PATCH', body: JSON.stringify(completedWork) })
      setSelectedLead(null)
      setCompletionLead(null)
      await loadData()
      setNotice('Данные завершенной заявки обновлены')
      return true
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось сохранить данные работы')
      return false
    }
  }

  async function removeLead(lead: Lead) {
    if (!window.confirm(`Удалить заявку от ${lead.name}?`)) return
    try {
      await request(`/admin/leads/${lead.id}`, { method: 'DELETE' })
      setSelectedLead(null)
      await loadData()
      setNotice('Заявка удалена')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Не удалось удалить заявку') }
  }

  async function removeItem(kind: 'projects' | 'news', id: string) {
    if (!window.confirm('Удалить эту запись?')) return
    try {
      await request(`/admin/${kind}/${id}`, { method: 'DELETE' })
      await loadData()
      setNotice('Запись удалена')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Не удалось удалить запись') }
  }

  async function removeWorkType(workType: WorkType) {
    if (!window.confirm(`Удалить тип работ «${workType.title}»? Существующие заявки сохранят название и расчет.`)) return
    try {
      await request(`/admin/work-types/${workType.id}`, { method: 'DELETE' })
      await loadData()
      setNotice('Тип работ удален')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Не удалось удалить тип работ') }
  }

  async function toggleWorkType(workType: WorkType) {
    try {
      await request(`/admin/work-types/${workType.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !workType.enabled }) })
      await loadData()
      setNotice(workType.enabled ? 'Тип работ скрыт с лендинга' : 'Тип работ опубликован')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Не удалось изменить видимость типа работ') }
  }

  async function removeManicureService(service: ManicureService) {
    if (!window.confirm(`Удалить услугу «${service.title}»? Уже отправленные заявки сохранят её название.`)) return
    try {
      await request(`/admin/manicure-services/${service.id}`, { method: 'DELETE' })
      await loadData()
      setNotice('Услуга удалена')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Не удалось удалить услугу') }
  }

  async function toggleManicureService(service: ManicureService) {
    try {
      await request(`/admin/manicure-services/${service.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !service.enabled }) })
      await loadData()
      setNotice(service.enabled ? 'Услуга скрыта из записи' : 'Услуга доступна для записи')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Не удалось изменить доступность услуги') }
  }

  if (session === 'checking') return <div className="screen-loading"><LoaderCircle className="spin" size={24} /></div>
  if (session === 'passwordReset' && passwordResetToken) return <><PasswordResetScreen token={passwordResetToken} onComplete={completePasswordReset} onCancel={() => { window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`); setPasswordResetToken(''); setSession('guest') }} /><NotificationViewport /></>
  if (session === 'setup') return <><SetupWizard onComplete={finishSetup} onCreateTelegramLink={createSetupTelegramLink} onCheckTelegram={checkSetupTelegram} /><NotificationViewport /></>
  if (session === 'guest') return <><LoginScreen username={username} password={password} setUsername={setUsername} setPassword={setPassword} onSubmit={login} onPasswordReset={() => void requestPasswordReset()} busy={busy} /><NotificationViewport /></>

  async function toggleClientBlock(client: Client) {
    const matched = matchingClientBlocks(client, blockedContacts)
    setBlockingClientId(client.id)
    try {
      if (matched.length) {
        await Promise.all(matched.map((contact) => request<void>(`/admin/blocked-contacts/${encodeURIComponent(contact.id)}`, { method: 'DELETE' })))
        setNotice('Клиент разблокирован')
      } else {
        const identifiers = clientBlockIdentifiers(client)
        if (!identifiers.length) throw new Error('У клиента не указан телефон или Telegram username')
        const results = await Promise.allSettled(identifiers.map((identifier) => request<BlockedContact>('/admin/blocked-contacts', { method: 'POST', body: JSON.stringify(identifier) })))
        const refreshed = await request<BlockedContact[]>('/admin/blocked-contacts')
        setBlockedContacts(refreshed)
        if (!matchingClientBlocks(client, refreshed).length) {
          const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
          throw failure?.reason ?? new Error('Не удалось заблокировать контакты клиента')
        }
        setNotice('Клиент заблокирован. Карточка добавлена в раздел «Блокировки»')
        return
      }
      setBlockedContacts(await request<BlockedContact[]>('/admin/blocked-contacts'))
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Не удалось изменить блокировку') }
    finally { setBlockingClientId(null) }
  }

  const blockedClientEntries = clients.map((client) => ({ client, matches: matchingClientBlocks(client, blockedContacts) })).filter(({ matches }) => matches.length > 0)
  const blockedClientContactIds = new Set(blockedClientEntries.flatMap(({ matches }) => matches.map(({ id }) => id)))
  const standaloneBlockedContacts = blockedContacts.filter((contact) => !blockedClientContactIds.has(contact.id))
  const currentTitle = view === 'leads' ? 'Заявки' : view === 'reviews' ? 'Отзывы' : view === 'projects' ? templateId === 'manicure' ? 'Работы мастера' : 'Портфолио' : view === 'news' ? 'Новости' : view === 'workTypes' ? 'Типы работ' : view === 'manicureServices' ? templateId === 'brows' ? 'Услуги бровей и ресниц' : 'Услуги маникюра' : view === 'clients' ? 'Клиенты · CRM' : view === 'schedule' ? 'График работы' : view === 'siteSettings' ? 'Настройки сайта' : view === 'finance' ? 'Финансы' : view === 'blockedContacts' ? 'Заблокированные контакты' : 'Конструктор сайта'
  const currentCount = view === 'leads' ? total : view === 'reviews' ? reviewPendingCount : view === 'projects' ? projects.length : view === 'news' ? news.length : view === 'workTypes' ? workTypes.length : view === 'manicureServices' ? manicureServices.length : view === 'clients' ? clients.length : view === 'schedule' ? workingHours.length : view === 'blockedContacts' ? blockedClientEntries.length + standaloneBlockedContacts.length : view === 'finance' ? null : landing?.sections.length ?? 0
  const calendarStripDays = Array.from({ length: calendarDaysLoaded }, (_, index) => shiftDateKey(calendarStripStart, index))
  const calendarLeads = leads.filter((lead) => lead.appointmentSlot?.slice(0, 10) === calendarDate).sort((left, right) => (left.appointmentSlot ?? '').localeCompare(right.appointmentSlot ?? ''))
  const todayKey = moscowDateKey()
  const currentMoscowTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
  const templateName = templateTabName.toLocaleUpperCase('ru-RU')
  const TemplateIcon = templateId === 'brows' ? Sparkles : Heart
  const allowedViews: View[] = ['leads', 'reviews', 'projects', 'manicureServices', 'clients', 'schedule', 'finance', 'builder', 'blockedContacts', 'siteSettings']

  return (
    <div className={`admin-shell admin-template-${templateId}`}>
      <NotificationViewport />
      {siteSettingsWarningOpen && <div className="modal-backdrop site-settings-warning-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSiteSettingsWarningOpen(false) }}><section className="site-settings-warning" role="dialog" aria-modal="true" aria-labelledby="site-settings-warning-title" aria-describedby="site-settings-warning-description"><div className="site-settings-warning-icon"><AlertTriangle size={21} /></div><span className="page-kicker">ВАЖНЫЕ ПАРАМЕТРЫ</span><h2 id="site-settings-warning-title">Проверьте значения перед изменением</h2><p id="site-settings-warning-description">Настройки влияют на работу сайта и уведомлений.</p><ul><li>Токены Telegram и MAX чувствительны к регистру. Пробел или изменённый символ может нарушить отправку уведомлений.</li><li>Интервал слотов влияет на доступное время записи, а адрес и инструкция отображаются клиентам.</li><li>После изменений проверьте данные и нажмите «Сохранить настройки».</li></ul><div className="site-settings-warning-actions"><button className="secondary-button" onClick={() => setSiteSettingsWarningOpen(false)}>Назад</button><button className="primary-button" onClick={() => { setSiteSettingsWarningOpen(false); setView('siteSettings') }}>Понимаю, открыть настройки</button></div></section></div>}
      {connectionModal && <div className="modal-backdrop telegram-connect-backdrop" role="presentation"><section className="editor-modal" role="dialog" aria-modal="true" aria-labelledby="notification-connect-title"><header><div><span className="page-kicker">ПОСЛЕДНИЙ ШАГ</span><h2 id="notification-connect-title">Подключите {connectionModal.channel === 'telegram' ? 'Telegram' : 'MAX'}</h2></div></header><p>Откройте бота и нажмите «Старт». После подтверждения статус канала обновится автоматически.</p><div className="editor-actions"><button className="secondary-button" onClick={() => setConnectionModal(null)}>Позже</button><a className="primary-button" href={connectionModal.url} target="_blank" rel="noopener noreferrer" onClick={() => beginChannelConnection(connectionModal.channel, connectionModal.expiresAt)}>Открыть бота <ArrowUpRight size={16} /></a></div></section></div>}
      {menuOpen && <button className="sidebar-backdrop" aria-label="Закрыть меню" onClick={() => setMenuOpen(false)} />}
      <aside className={menuOpen ? 'sidebar open' : 'sidebar'}>
        <a className="admin-brand" href="#dashboard"><span className="brand-symbol"><TemplateIcon size={20} /></span><span>{templateName}<small>ПАНЕЛЬ УПРАВЛЕНИЯ</small></span></a>
        <div className="side-caption">РАБОЧЕЕ ПРОСТРАНСТВО</div>
        <nav className="side-nav" aria-label="Разделы панели">
          {allowedViews.includes('leads') && <button className={view === 'leads' ? 'active' : ''} onClick={() => { setView('leads'); setMenuOpen(false) }}><ClipboardList size={18} /><span>Заявки</span><b>{summary.NEW}</b></button>}
          {allowedViews.includes('blockedContacts') && <button className={view === 'blockedContacts' ? 'active' : ''} onClick={() => { setView('blockedContacts'); setMenuOpen(false) }}><ShieldCheck size={18} /><span>Блокировки</span></button>}
          {allowedViews.includes('reviews') && <button className={view === 'reviews' ? 'active' : ''} onClick={() => { setView('reviews'); setMenuOpen(false) }}><Star size={18} /><span>Отзывы</span>{reviewPendingCount > 0 && <b>{reviewPendingCount}</b>}</button>}
          {allowedViews.includes('projects') && <button className={view === 'projects' ? 'active' : ''} onClick={() => { setView('projects'); setMenuOpen(false) }}><FileImage size={18} /><span>Работы мастера</span></button>}
          {allowedViews.includes('manicureServices') && <button id="onboarding-services-nav" className={view === 'manicureServices' ? 'active' : ''} onClick={() => { setView('manicureServices'); setMenuOpen(false) }}><Scissors size={18} /><span>Услуги</span></button>}
          {allowedViews.includes('clients') && <button className={view === 'clients' ? 'active' : ''} onClick={() => { setView('clients'); setMenuOpen(false) }}><Heart size={18} /><span>Клиенты · CRM</span></button>}
          {allowedViews.includes('schedule') && <button id="onboarding-schedule-nav" className={view === 'schedule' ? 'active' : ''} onClick={() => { setView('schedule'); setMenuOpen(false) }}><ClipboardList size={18} /><span>График работы</span></button>}
          {allowedViews.includes('finance') && <button className={view === 'finance' ? 'active' : ''} onClick={() => { setView('finance'); setMenuOpen(false) }}><BarChart3 size={18} /><span>Финансы</span></button>}
          {allowedViews.includes('news') && <button className={view === 'news' ? 'active' : ''} onClick={() => { setView('news'); setMenuOpen(false) }}><FileText size={18} /><span>Новости студии</span></button>}
          {allowedViews.includes('workTypes') && <button className={view === 'workTypes' ? 'active' : ''} onClick={() => { setView('workTypes'); setMenuOpen(false) }}><Wrench size={18} /><span>Типы работ</span></button>}
          {allowedViews.includes('builder') && <button className={view === 'builder' ? 'active' : ''} onClick={() => { setView('builder'); setMenuOpen(false) }}><LayoutDashboard size={18} /><span>Разделы сайта</span></button>}
          {allowedViews.includes('siteSettings') && <button className={view === 'siteSettings' ? 'active' : ''} onClick={() => { setSiteSettingsWarningOpen(true); setMenuOpen(false) }}><Wrench size={18} /><span>Настройки сайта</span></button>}
        </nav>
        <div className="sidebar-bottom"><span className="online-indicator" /><div><strong>Система работает</strong><small>Данные хранятся в PostgreSQL</small></div></div>
        <button className="reset-button" disabled={busy} onClick={() => void resetSite()}><Trash2 size={16} />Сбросить данные сайта</button>
        <button className="logout-button" onClick={logout}><LogOut size={17} />Выйти из панели</button>
      </aside>

      <main className="admin-main" id="dashboard">
        <header className="topbar"><button className="mobile-menu" aria-label="Открыть меню" onClick={() => setMenuOpen(!menuOpen)}><Menu size={20} /></button><div className="breadcrumbs">{templateTabName} <ArrowRight size={14} /> <strong>{currentTitle}</strong></div><div className="topbar-right"><span className="today-date">{new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}</span><button type="button" className="help-tour-button" onClick={startOnboarding} title="Запустить обучение панели"><HelpCircle size={16} /><span>Помощь / Обучение</span></button><button type="button" className="notification-sound-toggle" aria-pressed={soundEnabled} title={soundEnabled ? 'Выключить звук новых заявок' : 'Включить звук новых заявок'} onClick={() => { if (!soundEnabled) unlockSound(); setSoundEnabled((current) => !current) }}>{soundEnabled ? <Volume2 size={17} /> : <VolumeX size={17} />}<span>{soundEnabled ? 'Звук включён' : 'Звук выключен'}</span></button><span className="admin-avatar">{username.slice(0, 1).toUpperCase() || 'А'}</span></div></header>
        <div className={view === 'leads' ? 'page-content leads-page' : 'page-content'}>
          <div className="page-heading"><div><span className="page-kicker">{view === 'leads' ? 'ОБРАЩЕНИЯ / РАБОЧИЙ СПИСОК' : view === 'reviews' ? 'ОТЗЫВЫ / МОДЕРАЦИЯ' : view === 'projects' ? 'КОНТЕНТ / ОБЪЕКТЫ' : view === 'news' ? 'КОНТЕНТ / ПУБЛИКАЦИИ' : view === 'workTypes' || view === 'manicureServices' ? 'КАТАЛОГ / УСЛУГИ' : view === 'finance' ? 'ФИНАНСЫ / АНАЛИТИКА' : 'НАСТРОЙКА САЙТА / СТРУКТУРА'}</span><h1>{currentTitle}{currentCount !== null && <span className="heading-count">{currentCount}</span>}</h1></div>{(view === 'projects' || view === 'news' || view === 'workTypes' || view === 'manicureServices' || view === 'clients') && <button className="primary-button" onClick={() => view === 'projects' ? setProjectEditor(null) : view === 'news' ? setNewsEditor(null) : view === 'manicureServices' ? setManicureServiceEditor(null) : view === 'workTypes' ? setWorkTypeEditor(null) : setClientEditor(true)}><Plus size={17} />{view === 'projects' ? templateId === 'manicure' ? 'Добавить работу' : 'Добавить объект' : view === 'news' ? 'Новая новость' : view === 'manicureServices' ? 'Добавить услугу' : view === 'workTypes' ? 'Добавить тип работ' : 'Добавить клиента'}</button>}</div>
          {view === 'finance' && <FinanceSection loadReport={loadFinanceReport} loadExpenses={loadExpenses} createExpense={createExpense} deleteExpense={deleteExpense} />}
          {view === 'builder' && landing && <LandingBuilder initial={landing} onSaved={async () => { await loadData(); setNotice('Настройки лендинга сохранены') }} />}

          {view === 'blockedContacts' && <section className="data-section blocked-contacts-section">
            <div className="toolbar"><div><h2>Запретить новые заявки</h2><p>Заявки с указанного телефона или Telegram username будут отклоняться автоматически.</p></div></div>
            <form className="blocked-contact-form" onSubmit={(event) => {
              event.preventDefault()
              setBlockedContactSaving(true)
              void request<BlockedContact>('/admin/blocked-contacts', { method: 'POST', body: JSON.stringify({ kind: blockedContactKind, value: blockedContactValue }) })
                .then(async () => { setBlockedContactValue(''); setNotice('Контакт заблокирован'); setBlockedContacts(await request<BlockedContact[]>('/admin/blocked-contacts')) })
                .catch((error) => setNotice(error instanceof Error ? error.message : 'Не удалось заблокировать контакт'))
                .finally(() => setBlockedContactSaving(false))
            }}>
              <label><span>Тип контакта</span><select value={blockedContactKind} onChange={(event) => setBlockedContactKind(event.target.value as 'phone' | 'telegram')}><option value="phone">Номер телефона</option><option value="telegram">Telegram username</option></select></label>
              <label><span>{blockedContactKind === 'phone' ? 'Номер телефона' : 'Telegram username'}</span><input required type={blockedContactKind === 'phone' ? 'tel' : 'text'} inputMode={blockedContactKind === 'phone' ? 'tel' : undefined} autoComplete={blockedContactKind === 'phone' ? 'tel' : undefined} maxLength={blockedContactKind === 'phone' ? 18 : 512} value={blockedContactValue} onChange={(event) => setBlockedContactValue(blockedContactKind === 'phone' ? formatRussianPhone(parseRussianPhone(event.target.value)) : event.target.value)} placeholder={blockedContactKind === 'phone' ? '+7 (___) ___-__-__' : '@username'} /></label>
              <button className="primary-button" disabled={blockedContactSaving || (blockedContactKind === 'phone' ? parseRussianPhone(blockedContactValue).length !== 10 : !blockedContactValue.trim())}>{blockedContactSaving ? <LoaderCircle className="spin" size={16} /> : <Plus size={16} />}Заблокировать</button>
            </form>
            {busy ? <div className="panel-loading"><LoaderCircle className="spin" /></div> : blockedContacts.length ? <>
              {blockedClientEntries.length > 0 && <div className="crm-client-list blocked-crm-client-list">{blockedClientEntries.map(({ client }) => <div className="blocked-crm-client" key={client.id}><ClientSummaryCard client={client} blocked onOpen={() => setSelectedClient(client)} /><button className="secondary-button" disabled={blockingClientId === client.id} onClick={() => void toggleClientBlock(client)}>{blockingClientId === client.id ? <LoaderCircle className="spin" size={15} /> : <ShieldCheck size={15} />}Разблокировать</button></div>)}</div>}
              {standaloneBlockedContacts.length > 0 && <div className="blocked-contact-list">{standaloneBlockedContacts.map((contact) => <article className="blocked-contact-row" key={contact.id}><div><span>{contact.kind === 'phone' ? 'Телефон' : 'Telegram'}</span><strong>{contact.kind === 'telegram' ? `@${contact.value}` : contact.value}</strong><small>Добавлен {formatDate(contact.createdAt)}</small></div><button className="secondary-button" onClick={() => {
              void request<void>(`/admin/blocked-contacts/${encodeURIComponent(contact.id)}`, { method: 'DELETE' })
                .then(async () => { setNotice('Блокировка снята'); setBlockedContacts(await request<BlockedContact[]>('/admin/blocked-contacts')) })
                .catch((error) => setNotice(error instanceof Error ? error.message : 'Не удалось снять блокировку'))
            }}>Разблокировать</button></article>)}</div>}
              {blockedClientEntries.length === 0 && standaloneBlockedContacts.length === 0 && <p className="content-empty">Заблокированных контактов пока нет</p>}
            </> : <p className="content-empty">Заблокированных контактов пока нет</p>}
          </section>}

          {view === 'leads' && <>
            <section className="summary-grid" aria-label="Сводка заявок">
              <SummaryCard label="Всего обращений" detail="За всё время" value={summary.total} icon={<ClipboardList size={17} />} tone="neutral" active={statusFilter === 'ALL'} onClick={() => { setStatusFilter('ALL'); setPage(1) }} />
              <SummaryCard label="Ожидают ответа" detail="Новые заявки" value={summary.NEW} icon={<ArrowDownLeft size={17} />} tone="orange" active={statusFilter === 'NEW'} onClick={() => { setStatusFilter('NEW'); setPage(1) }} />
              <SummaryCard label="В работе" detail="Принятые заявки" value={summary.IN_WORK} icon={<Check size={17} />} tone="green" active={statusFilter === 'IN_WORK'} onClick={() => { setStatusFilter('IN_WORK'); setPage(1) }} />
              <SummaryCard label="Завершены" detail="Выполненные заявки" value={summary.COMPLETED} icon={<Check size={17} />} tone="neutral" active={statusFilter === 'COMPLETED'} onClick={() => { setStatusFilter('COMPLETED'); setPage(1) }} />
            </section>
            <section className="data-section">
              <div className="toolbar leads-toolbar"><div><h2>{leadsMode === 'calendar' ? 'Рабочий список' : 'Обращения'}</h2><p>{leadsMode === 'calendar' ? 'Записи по дням · до 50 заявок с учётом фильтров' : `Заявки с сайта и записи на услуги · по ${leadsPageSize} на странице`}</p></div><div className="leads-toolbar-actions"><button className="primary-button add-lead-button" onClick={() => setManualLeadDraft({ date: calendarDate, time: '10:00' })}><Plus size={15} /><span>Добавить запись</span></button><div className="leads-view-toggle" role="group" aria-label="Режим отображения заявок"><button className={leadsMode === 'calendar' ? 'active' : ''} onClick={() => { setPage(1); setLeadsMode('calendar') }} aria-pressed={leadsMode === 'calendar'} title="Календарь по дням"><CalendarDays size={16} /><span>Календарь</span></button><button className={leadsMode === 'list' ? 'active' : ''} onClick={() => { setPage(1); setLeadsMode('list') }} aria-pressed={leadsMode === 'list'} title="Список обращений"><ClipboardList size={16} /><span>Список</span></button></div><button className="icon-button" onClick={() => void loadData()} title="Обновить заявки"><ArrowRight size={17} /></button></div></div>
              <div className="filters"><label className="search-box"><Search size={17} /><input placeholder="Имя, телефон или комментарий" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} />{search && <button type="button" className="search-clear" aria-label="Очистить поиск" onClick={() => { setSearch(''); setPage(1) }}><X size={15} /></button>}</label><div className="filter-select"><select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1) }} aria-label="Фильтр по статусу"><option value="ALL">Все статусы</option>{Object.entries(statusNames).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select><ChevronDown size={16} /></div></div>
              {leadsMode === 'calendar' && <div className="calendar-workspace">
                <div className="calendar-date-bar"><div className="calendar-date-controls"><button className="icon-button" onClick={() => navigateCalendarWeek(-7)} aria-label="Предыдущая неделя"><ArrowLeft size={16} /></button><button className="calendar-today-button" onClick={() => selectCalendarDate(todayKey)}>Сегодня</button><button className="icon-button" onClick={() => navigateCalendarWeek(7)} aria-label="Следующая неделя"><ArrowRight size={16} /></button></div><label className="calendar-date-picker" aria-label="Выбрать дату"><CalendarDays size={16} /><input type="date" value={calendarDate} onChange={(event) => event.target.value && selectCalendarDate(event.target.value)} /></label></div>
                <div
                  ref={calendarStripRef}
                  className={`calendar-day-strip ${calendarIsDragging ? 'is-dragging' : ''}`}
                  aria-label="Календарь по дням. Перетащите полосу и нажмите на нужную дату"
                  onClickCapture={(event) => {
                    if (!suppressCalendarClickRef.current) return
                    suppressCalendarClickRef.current = false
                    if (suppressCalendarClickTimeoutRef.current !== null) {
                      window.clearTimeout(suppressCalendarClickTimeoutRef.current)
                      suppressCalendarClickTimeoutRef.current = null
                    }
                    event.preventDefault()
                    event.stopPropagation()
                  }}
                  onScroll={(event) => {
                    const strip = event.currentTarget
                    if (calendarStripReadyRef.current && strip.scrollLeft <= strip.clientWidth * 0.5 && !pendingCalendarPrependRef.current) {
                      pendingCalendarPrependRef.current = { scrollLeft: strip.scrollLeft, scrollWidth: strip.scrollWidth }
                      setCalendarStripStart((start) => shiftDateKey(start, -30))
                      setCalendarDaysLoaded((days) => days + 30)
                    }
                    if (strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - strip.clientWidth * 1.5) {
                      setCalendarDaysLoaded((days) => days + 30)
                    }
                  }}
                  onPointerDown={(event) => {
                    if (event.pointerType !== 'mouse' || event.button !== 0) return
                    suppressCalendarClickRef.current = false
                    if (suppressCalendarClickTimeoutRef.current !== null) {
                      window.clearTimeout(suppressCalendarClickTimeoutRef.current)
                      suppressCalendarClickTimeoutRef.current = null
                    }
                    calendarDragRef.current = { pointerId: event.pointerId, startX: event.clientX, startScrollLeft: event.currentTarget.scrollLeft, dragging: false }
                    event.currentTarget.setPointerCapture(event.pointerId)
                  }}
                  onPointerMove={(event) => {
                    const drag = calendarDragRef.current
                    if (!drag || drag.pointerId !== event.pointerId) return
                    const deltaX = event.clientX - drag.startX
                    if (!drag.dragging && Math.abs(deltaX) > 8) {
                      drag.dragging = true
                      setCalendarIsDragging(true)
                    }
                    if (drag.dragging) {
                      event.currentTarget.scrollLeft = drag.startScrollLeft - deltaX
                      event.preventDefault()
                    }
                  }}
                  onPointerUp={(event) => {
                    const drag = calendarDragRef.current
                    if (!drag || drag.pointerId !== event.pointerId) return
                    if (drag.dragging) {
                      suppressCalendarClickRef.current = true
                      suppressCalendarClickTimeoutRef.current = window.setTimeout(() => {
                        suppressCalendarClickRef.current = false
                        suppressCalendarClickTimeoutRef.current = null
                      }, 700)
                    }
                    calendarDragRef.current = null
                    setCalendarIsDragging(false)
                  }}
                  onPointerCancel={() => { calendarDragRef.current = null; setCalendarIsDragging(false) }}
                >{calendarStripDays.map((day) => { const info = formatDayStrip(day); const count = leads.filter((lead) => lead.appointmentSlot?.slice(0, 10) === day).length; return <button data-calendar-day={day} className={`calendar-day ${count ? 'has-bookings' : ''} ${calendarDate === day ? 'active' : ''} ${day === todayKey ? 'is-today' : ''}`} key={day} onClick={() => { if (!suppressCalendarClickRef.current) selectCalendarDate(day) }} aria-pressed={calendarDate === day}><span>{info.weekday}</span><strong>{info.date}</strong><small><i />{count || '—'}</small></button> })}</div>
                <div className="calendar-selected-heading"><div><span>{formatDayStrip(calendarDate).weekday}, {calendarDate === todayKey ? 'сегодня' : formatDayStrip(calendarDate).date}</span><strong>{calendarLeads.length} {calendarLeads.length === 1 ? 'запись' : calendarLeads.length >= 2 && calendarLeads.length <= 4 ? 'записи' : 'записей'}</strong></div>{calendarDate !== todayKey && <button onClick={() => selectCalendarDate(todayKey)}>Перейти к сегодняшнему дню</button>}</div>
                {busy ? <div className="calendar-empty"><LoaderCircle className="spin" size={22} />Загружаем расписание</div> : <div className="timeline-grid"><div className="timeline-hours">{Array.from({ length: 13 }, (_, index) => <div className="timeline-hour" key={index}><span>{String(index + 9).padStart(2, '0')}:00</span></div>)}</div><div className="timeline-track">
                  {Array.from({ length: 13 }, (_, index) => <div className="timeline-hour-line" key={index} />)}
                  {Array.from({ length: 24 }, (_, index) => { const minutes = index * 30; const hour = 9 + Math.floor(minutes / 60); const minute = minutes % 60; const time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`; const start = minutes; const occupied = calendarLeads.some((lead) => { const leadStart = Number(lead.appointmentSlot?.slice(11, 13) ?? 9) * 60 + Number(lead.appointmentSlot?.slice(14, 16) ?? 0) - 9 * 60; return start >= leadStart && start < leadStart + Math.max(30, lead.durationMinutes ?? 60) }); return !occupied && <button type="button" className="timeline-slot-hit" key={time} style={{ top: `${minutes * 112 / 60}px` }} onClick={() => setManualLeadDraft({ date: calendarDate, time })} aria-label={`Создать запись ${time}`}><span>{time}</span><Plus size={13} /></button> })}
                  {calendarDate === todayKey && currentMoscowTime >= '09:00' && currentMoscowTime <= '21:00' && <div className="timeline-now" style={{ top: `${((Number(currentMoscowTime.slice(0, 2)) - 9) * 60 + Number(currentMoscowTime.slice(3, 5))) * 112 / 60}px` }}><i /><span>Сейчас</span></div>}
                  {calendarLeads.map((lead) => { const time = lead.appointmentSlot?.slice(11, 16) ?? '09:00'; const [hour, minute] = time.split(':').map(Number); const top = ((hour - 9) * 60 + minute); const duration = Math.max(30, lead.durationMinutes ?? 60); const tone = hour < 12 ? 'morning' : hour < 17 ? 'daytime' : 'evening'; const price = lead.totalPrice ?? lead.estimate; return <article className={`timeline-lead ${tone}`} key={lead.id} style={{ top: `${top * 112 / 60}px`, minHeight: `${duration * 112 / 60}px` }} onClick={() => setSelectedLead(lead)} role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedLead(lead) } }} aria-label={`Открыть заявку ${lead.name}, ${time}`}>
                    <div className="timeline-lead-time"><strong>{time}</strong><span>{duration} мин.</span></div><div className="timeline-lead-main"><div className="timeline-lead-title"><strong>{lead.name}</strong><a href={`tel:${lead.phone.replace(/[^+\d]/g, '')}`} onClick={(event) => event.stopPropagation()}>{lead.phone}</a></div><p>{lead.service}</p><div className="timeline-lead-meta"><div className="lead-status-stack"><StatusBadge status={lead.status} /><BookingStatusBadge lead={lead} /></div>{price !== null && price !== undefined && <strong className="timeline-lead-price">{new Intl.NumberFormat('ru-RU').format(Number(price))} ₽</strong>}{(lead.discountPercent ?? 0) > 0 && <span className="discount-badge">Скидка {lead.discountPercent}%</span>}</div></div><button className="delete-action" title="Удалить заявку" aria-label={`Удалить заявку от ${lead.name}`} onClick={(event) => { event.stopPropagation(); void removeLead(lead) }}><Trash2 size={15} /></button>
                  </article> })}{!calendarLeads.length && <div className="timeline-no-bookings">На этот день записей нет</div>}
                </div></div>}
              </div>}
              {leadsMode === 'list' && <><div className="table-wrap"><table><thead><tr><th>КЛИЕНТ</th><th>УСЛУГА И ДЕТАЛИ</th><th>СТАТУС</th><th>ДАТА ОБРАЩЕНИЯ</th><th></th></tr></thead><tbody>
              {busy ? <tr><td colSpan={5} className="table-state"><LoaderCircle className="spin" size={22} />Загружаем заявки</td></tr> : leads.length ? leads.map((lead) => <tr key={lead.id} onClick={() => setSelectedLead(lead)} className="clickable-row">
                <td><strong>{lead.name}</strong><a href={`tel:${lead.phone.replace(/[^+\d]/g, '')}`} onClick={(event) => event.stopPropagation()}>{lead.phone}</a></td>
                <td>{lead.service}{lead.appointmentSlot ? <small className="lead-volume">Запись: {formatAppointment(lead.appointmentSlot)}</small> : null}{lead.quantity !== null && lead.unit ? <small className="lead-volume">{lead.quantity} {lead.unit}</small> : null}{lead.totalPrice !== null && lead.totalPrice !== undefined && <small className="lead-volume">Итого: {new Intl.NumberFormat('ru-RU').format(Number(lead.totalPrice))} ₽</small>}</td>
                <td><div className="lead-status-stack"><StatusBadge status={lead.status} /><BookingStatusBadge lead={lead} /></div>{(lead.discountPercent ?? 0) > 0 && <span className="discount-badge">Скидка {lead.discountPercent}% · Новый клиент</span>}</td>
                <td>{formatDate(lead.createdAt)}</td>
                <td><div className="lead-row-actions"><button className="delete-action" title="Удалить заявку" aria-label={`Удалить заявку от ${lead.name}`} onClick={(event) => { event.stopPropagation(); void removeLead(lead) }}><Trash2 size={16} /></button><ArrowUpRight size={16} /></div></td>
              </tr>) : <tr><td colSpan={5} className="empty-state"><ClipboardList size={27} /><strong>Заявок пока нет</strong><span>Новые обращения появятся здесь</span></td></tr>}
              </tbody></table></div>
              <div className="table-footer"><span>Показано {total ? (page - 1) * leadsPageSize + 1 : 0}–{Math.min(page * leadsPageSize, total)} из {total}</span><div className="pagination"><button disabled={page <= 1 || busy} onClick={() => setPage(page - 1)} aria-label="Предыдущая страница"><ArrowLeft size={15} /></button><span>{page} / {Math.max(1, Math.ceil(total / leadsPageSize))}</span><button disabled={page >= Math.ceil(total / leadsPageSize) || busy} onClick={() => setPage(page + 1)} aria-label="Следующая страница"><ArrowRight size={15} /></button></div></div></>}
            </section>
          </>}

          {view === 'reviews' && <section className="data-section reviews-admin-section">
            <div className="toolbar"><div><h2>Модерация отзывов</h2><p>{reviewPendingCount} отзыва ожидают проверки</p></div><button className="icon-button" onClick={() => void loadData()} title="Обновить отзывы"><ArrowRight size={17} /></button></div>
            <div className="filters">
              <div className="filter-select"><select value={reviewStatusFilter} onChange={(event) => setReviewStatusFilter(event.target.value as ReviewStatus | 'ALL')} aria-label="Фильтр по статусу отзыва">
                <option value="PENDING">На модерации</option><option value="APPROVED">Опубликованные</option><option value="REJECTED">Отклонённые</option><option value="ALL">Все отзывы</option>
              </select><ChevronDown size={16} /></div>
            </div>
            {busy ? <div className="panel-loading"><LoaderCircle className="spin" /></div> : reviews.length ? <div className="reviews-admin-list">{reviews.map((review) => <article className="review-admin-card" key={review.id}>
              <header><div><span className={`review-status review-status-${review.status.toLowerCase()}`}>{review.status === 'PENDING' ? 'На модерации' : review.status === 'APPROVED' ? 'Опубликован' : 'Отклонён'}</span><h3>{review.name}</h3></div><button className="delete-action" title="Удалить отзыв" aria-label={`Удалить отзыв ${review.name}`} onClick={() => void removeReview(review)}><Trash2 size={16} /></button></header>
              <p>{review.body}</p>
              <div className="review-admin-meta"><span><Star size={14} fill="currentColor" /> {review.rating}/5</span>{review.service && <span>{review.service}</span>}{review.visitAt && <time dateTime={review.visitAt}>Визит: {formatAppointment(review.visitAt.slice(0, 16))}</time>}<time dateTime={review.createdAt}>Отправлен: {formatDate(review.createdAt)}</time></div>
              <div className="review-admin-actions">
                {review.status !== 'APPROVED' && <button className="status-action accept" onClick={() => void moderateReview(review, 'APPROVED')}><Check size={16} />Опубликовать</button>}
                {review.status !== 'REJECTED' && <button className="status-action reject" onClick={() => void moderateReview(review, 'REJECTED')}><X size={16} />Отклонить</button>}
              </div>
            </article>)}</div> : <p className="content-empty">Отзывов с этим статусом пока нет</p>}
          </section>}

          {view === 'projects' && <section className="content-grid">{busy ? <div className="panel-loading"><LoaderCircle className="spin" /></div> : projects.length ? projects.map((project) => <article className="content-card" key={project.id}><div className="content-cover" style={{ backgroundImage: `url("${project.imageUrl}")` }}><span className={project.isPublished ? 'publish-tag live' : 'publish-tag'}>{project.isPublished ? 'Опубликован' : 'Черновик'}</span></div><div className="content-card-body"><span>{project.category}{templateId === 'manicure' || templateId === 'cafe' ? '' : ` · ${project.location}`}</span><h2>{project.title}</h2><p>{templateId === 'cafe' && project.price !== null && project.price !== undefined ? `${new Intl.NumberFormat('ru-RU').format(project.price)} ₽` : templateId === 'manicure' ? 'Работа мастера' : project.duration || (project.area ? `${project.area} м²` : 'Площадь не указана')}</p>{project.description && <p>{project.description}</p>}<div className="card-actions"><button onClick={() => setProjectEditor(project)}>Изменить <ArrowUpRight size={14} /></button><button className="delete-action" onClick={() => void removeItem('projects', project.id)} aria-label={`Удалить ${project.title}`}><X size={16} /></button></div></div></article>) : <EmptyContent title="Работы еще не добавлены" action="Добавить первый объект" onClick={() => setProjectEditor(null)} />}</section>}

          {view === 'news' && <section className="news-admin-list">{busy ? <div className="panel-loading"><LoaderCircle className="spin" /></div> : news.length ? news.map((item) => <article className="news-admin-row" key={item.id}><div className="news-date-block"><span>{new Date(item.publishedAt).toLocaleDateString('ru-RU', { day: '2-digit' })}</span><small>{new Date(item.publishedAt).toLocaleDateString('ru-RU', { month: 'short' })}</small></div><div className="news-admin-copy"><div><span className={item.isPublished ? 'publish-tag live' : 'publish-tag'}>{item.isPublished ? 'Опубликована' : 'Черновик'}</span><h2>{item.title}</h2><p>{item.summary}</p></div></div><button className="row-edit" onClick={() => setNewsEditor(item)}>Редактировать <ArrowUpRight size={15} /></button><button className="delete-action" onClick={() => void removeItem('news', item.id)} aria-label={`Удалить ${item.title}`}><X size={16} /></button></article>) : <EmptyContent title="Публикаций пока нет" action="Создать первую новость" onClick={() => setNewsEditor(null)} />}</section>}

          {view === 'workTypes' && <section className="worktype-list">{busy ? <div className="panel-loading"><LoaderCircle className="spin" /></div> : workTypes.length ? workTypes.map((workType) => <article className={`worktype-row ${workType.enabled ? '' : 'is-disabled'}`} key={workType.id}><div><span className={workType.enabled ? 'publish-tag live' : 'publish-tag'}>{workType.enabled ? 'На лендинге' : 'Скрыт'}</span><h2>{workType.title}</h2><p>{new Intl.NumberFormat('ru-RU').format(workType.pricePerUnit)} ₽ за {workType.unit}</p></div><div className="worktype-actions"><button className="row-edit" onClick={() => setWorkTypeEditor(workType)}>Изменить <ArrowUpRight size={15} /></button><button className="secondary-button" onClick={() => void toggleWorkType(workType)}>{workType.enabled ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}{workType.enabled ? 'Скрыть' : 'Опубликовать'}</button><button className="delete-action" title="Удалить тип работ" aria-label={`Удалить ${workType.title}`} onClick={() => void removeWorkType(workType)}><Trash2 size={16} /></button></div></article>) : <EmptyContent title="Типы работ не настроены" action="Добавить тип работ" onClick={() => setWorkTypeEditor(null)} />}</section>}
          {view === 'manicureServices' && <section id="onboarding-services-panel" className="worktype-list">{busy ? <div className="panel-loading"><LoaderCircle className="spin" /></div> : manicureServices.length ? manicureServices.map((service) => <article className={`worktype-row ${service.enabled ? '' : 'is-disabled'}`} key={service.id}><div><span className={service.enabled ? 'publish-tag live' : 'publish-tag'}>{service.enabled ? (service.isAddon ? 'Дополнительная опция' : 'Основная услуга') : 'Скрыта'}</span><h2>{service.title}</h2><p>{new Intl.NumberFormat('ru-RU').format(Number(service.price))} ₽ · {service.durationMinutes} мин.</p>{service.description && <p>{service.description}</p>}</div><div className="worktype-actions"><button className="row-edit" onClick={() => setManicureServiceEditor(service)}>Изменить <ArrowUpRight size={15} /></button><button className="secondary-button" onClick={() => void toggleManicureService(service)}>{service.enabled ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}{service.enabled ? 'Скрыть' : 'Показывать'}</button><button className="delete-action" title="Удалить услугу" aria-label={`Удалить ${service.title}`} onClick={() => void removeManicureService(service)}><Trash2 size={16} /></button></div></article>) : <EmptyContent title="Услуги не добавлены" action="Добавить первую услугу" onClick={() => setManicureServiceEditor(null)} />}</section>}
          {view === 'clients' && <><div className="filters"><label className="search-box"><Search size={17} /><input placeholder="Поиск по имени, телефону, Telegram или MAX" value={search} onChange={(event) => setSearch(event.target.value)} /><kbd>⌕</kbd></label><button className="icon-button" onClick={() => void loadData()} title="Обновить список"><ArrowRight size={17} /></button></div><section className="worktype-list crm-client-list" aria-label="Клиенты">{busy ? <div className="panel-loading"><LoaderCircle className="spin" /></div> : clients.length ? clients.map((client) => {
            const latestLead = client.leads[0]
            const username = client.telegramUsername || latestLead?.telegramUsername
            const maxContact = client.maxUsername || latestLead?.maxUsername
            const aliasCount = new Set([...client.phoneAliases, ...client.usernameAliases, ...(client.maxAliases ?? [])].map((alias) => alias.name.toLocaleLowerCase('ru-RU'))).size
            const extraNameCount = aliasCount - 1
            const extraNameWord = extraNameCount % 10 === 1 && extraNameCount % 100 !== 11 ? 'имя' : extraNameCount % 10 >= 2 && extraNameCount % 10 <= 4 && (extraNameCount % 100 < 12 || extraNameCount % 100 > 14) ? 'имени' : 'имён'
            const clientBlocked = matchingClientBlocks(client, blockedContacts).length > 0
            return <article className={`crm-client-card ${clientBlocked ? 'is-blocked' : ''}`} key={client.id} onClick={() => setSelectedClient(client)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedClient(client) } }} tabIndex={0} role="button" aria-label={`Открыть профиль клиента ${client.name}`}>
              <div className="crm-card-topline"><span className="crm-card-avatar">{client.name.slice(0, 1).toLocaleUpperCase('ru-RU')}</span><span className="crm-card-visits"><Heart size={13} /> {client.leads.length} {client.leads.length === 1 ? 'визит' : 'визитов'}</span></div>
              <div className="crm-card-name-row"><h2>{client.name}</h2>{clientBlocked && <span className="crm-blocked-badge">Заблокирован</span>}{aliasCount > 1 && <span className="crm-alias-badge">+{extraNameCount} {extraNameWord}</span>}</div>
              <div className="crm-card-contacts">{client.phone ? <a href={`tel:${client.phone.replace(/[^+\d]/g, '')}`} onClick={(event) => event.stopPropagation()}>{client.phone}</a> : <span>Телефон не указан</span>}{username && <a href={`https://t.me/${username.replace(/^@+/, '')}`} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>@{username.replace(/^@+/, '')}</a>}{maxContact && (maxContact.startsWith('@') ? <a href={`https://max.ru/${maxContact.slice(1)}`} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>{maxContact}</a> : <span>MAX {maxContact}</span>)}</div>
              <div className="crm-card-metrics"><div><small>Общий LTV</small><strong>{new Intl.NumberFormat('ru-RU').format(Number(client.totalSpent))} ₽</strong></div><div><small>Последняя запись</small><strong>{latestLead ? latestLead.appointmentSlot ? formatAppointment(latestLead.appointmentSlot) : formatDate(latestLead.createdAt) : 'Пока нет'}</strong></div></div>
              <div className="crm-card-bottom"><span>{latestLead ? statusNames[latestLead.status] : 'Новый клиент'}</span><span className="crm-open-profile">Профиль <ArrowUpRight size={15} /></span></div>
            </article>
          }) : <p className="content-empty">Клиенты не найдены</p>}</section></>}
          {view === 'schedule' && <section className="schedule-page" id="onboarding-schedule-panel">
            <div className="schedule-card">
              <div className="schedule-header"><div><span className="schedule-eyebrow">НЕДЕЛЬНОЕ РАСПИСАНИЕ</span><h2>Рабочие дни</h2><p className="schedule-note">Время указано по Москве</p></div>{workingHours.find((hour) => hour.weekday === 1 && hour.enabled) && <button type="button" className="secondary-button schedule-copy" onClick={() => setWorkingHours((rows) => {
                const monday = rows.find((row) => row.weekday === 1 && row.enabled)
                return monday ? rows.map((row) => row.weekday >= 1 && row.weekday <= 5 ? { ...row, openTime: monday.openTime, closeTime: monday.closeTime } : row) : rows
              })}>Применить к будням</button>}</div>
              <div className="schedule-days">{[...workingHours].sort((a, b) => (a.weekday + 6) % 7 - (b.weekday + 6) % 7).map((hour) => <article className={`schedule-day-row ${hour.enabled ? '' : 'is-off'}`} key={hour.weekday}>
                <label className="check-field"><input type="checkbox" checked={hour.enabled} onChange={(event) => setWorkingHours((rows) => rows.map((row) => row.weekday === hour.weekday ? { ...row, enabled: event.target.checked } : row))} />{['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'][hour.weekday]}</label>
                {hour.enabled ? <><input aria-label={`${['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'][hour.weekday]}: начало`} type="time" value={hour.openTime} onChange={(event) => setWorkingHours((rows) => rows.map((row) => row.weekday === hour.weekday ? { ...row, openTime: event.target.value } : row))} /><span className="schedule-time-dash">—</span><input aria-label={`${['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'][hour.weekday]}: окончание`} type="time" value={hour.closeTime} onChange={(event) => setWorkingHours((rows) => rows.map((row) => row.weekday === hour.weekday ? { ...row, closeTime: event.target.value } : row))} /></> : <span className="schedule-off-label">Выходной</span>}
              </article>)}</div>
              <button className="primary-button schedule-save" onClick={() => void request('/admin/working-hours', { method: 'PUT', body: JSON.stringify(workingHours) }).then(() => setNotice('График сохранён')).catch((error) => setNotice(error.message))}>Сохранить график</button>
            </div>
            <section className="schedule-blocks-panel" aria-label="Управление закрытыми интервалами">
            <form className="schedule-block-form" onSubmit={(event) => {
              event.preventDefault()
              const form = event.currentTarget
              const data = new FormData(form)
              const startsAt = new Date(`${String(data.get('startsAt'))}:00+03:00`).toISOString()
              const endsAt = new Date(`${String(data.get('endsAt'))}:00+03:00`).toISOString()
              void request<BlockedSlot>('/admin/blocked-slots', { method: 'POST', body: JSON.stringify({ startsAt, endsAt, reason: data.get('reason') }) })
                .then((block) => {
                  form.reset()
                  setBlockedSlots((items) => [...items, block].filter((item) => new Date(item.endsAt) > new Date()).sort((a, b) => a.startsAt.localeCompare(b.startsAt)))
                  setNotice('Интервал заблокирован')
                })
                .catch((error) => setNotice(error.message))
            }}>
              <div className="schedule-block-heading"><span className="schedule-eyebrow">РАСПИСАНИЕ</span><h2>Закрыть интервал</h2><p>Укажите время, когда записи недоступны</p></div>
              <label>Начало<input name="startsAt" type="datetime-local" required /></label>
              <label>Окончание<input name="endsAt" type="datetime-local" required /></label>
              <label className="schedule-block-reason">Причина<input name="reason" maxLength={200} placeholder="Например, личные дела" /></label>
              <button className="primary-button"><X size={15} />Закрыть интервал</button>
            </form>
            <div className="blocked-slot-list" aria-label="Закрытые интервалы">
            <div className="blocked-slot-heading"><div><span className="schedule-eyebrow">УПРАВЛЕНИЕ ДОСТУПНОСТЬЮ</span><h2>Закрытые интервалы</h2><p>{blockedSlots.length ? `Активных блокировок: ${blockedSlots.length}` : 'Будущие и текущие блокировки'}</p></div><button className="icon-button" onClick={() => void loadData()} title="Обновить интервалы"><ArrowRight size={17} /></button></div>
            {blockedSlots.length ? <div className="blocked-slot-items">{blockedSlots.map((block) => <article className="blocked-slot-item" key={block.id}>
              <div className="blocked-slot-copy"><h3>{formatBlockedSlot(block.startsAt)} <span>—</span> {formatBlockedSlot(block.endsAt)}</h3><p>{block.reason?.trim() || 'Причина не указана'}</p></div>
              <button className="secondary-button" disabled={openingBlockedSlotId === block.id} onClick={() => {
                setOpeningBlockedSlotId(block.id)
                void request<void>(`/admin/blocked-slots/${encodeURIComponent(block.id)}`, { method: 'DELETE' })
                  .then(() => { setBlockedSlots((items) => items.filter((item) => item.id !== block.id)); setNotice('Интервал открыт') })
                  .catch((error) => setNotice(error instanceof Error ? error.message : 'Не удалось открыть интервал'))
                  .finally(() => setOpeningBlockedSlotId(null))
              }}>{openingBlockedSlotId === block.id ? 'Открываем…' : <><Trash2 size={15} />Открыть</>}</button>
            </article>)}</div> : <p className="blocked-slot-empty">Активных блокировок пока нет</p>}
            </div>
            </section>
          </section>}
          {view === 'siteSettings' && siteSettings && <section className="worktype-list"><article className="worktype-row site-settings-card"><div className="site-settings-fields">
            <h2>Шаблон и оформление</h2>
            <div id="onboarding-notification-channels" className="notification-channels">
              <article className="notification-channel">
                <div className="notification-channel-heading"><h3>Telegram</h3><span className={`telegram-connection-status ${siteSettings.telegramAdminChatId ? 'connected' : pendingChannels.has('telegram') ? 'pending' : ''}`}><i />{siteSettings.telegramAdminChatId ? 'Подключено' : pendingChannels.has('telegram') ? 'Ожидаем подтверждение' : 'Не подключено'}</span></div>
                {siteSettings.telegramAdminChatId
                  ? <button className="secondary-button" disabled={disconnectingChannel !== null} onClick={() => void disconnectChannel('telegram')}>{disconnectingChannel === 'telegram' ? 'Отключаем…' : 'Отключить Telegram'}</button>
                  : siteSettings.telegramBotToken
                    ? <button id="onboarding-telegram-connect" className="secondary-button" disabled={pendingChannels.has('telegram') || creatingConnection === 'telegram'} onClick={() => void createChannelConnection('telegram')}>{creatingConnection === 'telegram' ? 'Готовим ссылку…' : pendingChannels.has('telegram') ? 'Ожидаем подтверждение…' : 'Подключить Telegram'}</button>
                    : <p>Добавьте токен бота Telegram ниже, чтобы подключить этот канал.</p>}
              </article>
              <article className="notification-channel">
                <div className="notification-channel-heading"><h3>MAX</h3><span className={`telegram-connection-status ${siteSettings.maxAdminUserId ? 'connected' : pendingChannels.has('max') ? 'pending' : ''}`}><i />{siteSettings.maxAdminUserId ? 'Подключено' : pendingChannels.has('max') ? 'Ожидаем подтверждение' : 'Не подключено'}</span></div>
                {siteSettings.maxAdminUserId
                  ? <button className="secondary-button" disabled={disconnectingChannel !== null} onClick={() => void disconnectChannel('max')}>{disconnectingChannel === 'max' ? 'Отключаем…' : 'Отключить MAX'}</button>
                  : siteSettings.maxBotToken
                    ? <button className="secondary-button" disabled={pendingChannels.has('max') || creatingConnection === 'max'} onClick={() => void createChannelConnection('max')}>{creatingConnection === 'max' ? 'Готовим ссылку…' : pendingChannels.has('max') ? 'Ожидаем подтверждение…' : 'Подключить MAX'}</button>
                    : <p>Добавьте токен бота MAX ниже, чтобы подключить этот канал.</p>}
              </article>
              <p className="notification-channels-note">Можно подключить Telegram, MAX или оба мессенджера — уведомления будут отправляться во все активные каналы.</p>
            </div>
            <label>Шаблон<select value={siteSettings.templateName} disabled><option value="manicure">Маникюр</option><option value="brows">Ресницы и брови</option></select></label>
            <label>Основной цвет<input type="color" value={siteSettings.themeConfig.primaryColor ?? '#c47d69'} onChange={(event) => setSiteSettings({ ...siteSettings, themeConfig: { ...siteSettings.themeConfig, primaryColor: event.target.value } })} /></label>
            <label>Специалист<input value={siteSettings.nicheSettings.specialistTitle ?? ''} onChange={(event) => setSiteSettings({ ...siteSettings, nicheSettings: { ...siteSettings.nicheSettings, specialistTitle: event.target.value } })} /></label>
            <label>Интервал слотов, минут<input type="number" min={5} max={120} value={siteSettings.nicheSettings.slotStepMinutes ?? 30} onChange={(event) => setSiteSettings({ ...siteSettings, nicheSettings: { ...siteSettings.nicheSettings, slotStepMinutes: Number(event.target.value) } })} /></label>
            <label id="onboarding-telegram-token">Токен Telegram-бота<input type="password" autoComplete="new-password" placeholder={siteSettings.telegramBotToken ? 'Токен подключён · введите новый для замены' : 'Вставьте токен от @BotFather'} value={botTokenDraft} onChange={(event) => setBotTokenDraft(event.target.value)} /></label>
            <label id="onboarding-max-token">Токен бота MAX<input type="password" autoComplete="new-password" placeholder={siteSettings.maxBotToken ? `Бот @${siteSettings.maxBotUsername ?? ''} настроен · введите новый для замены` : 'Вставьте токен бота MAX'} value={maxBotTokenDraft} onChange={(event) => setMaxBotTokenDraft(event.target.value)} /></label>
            <label>Возврат клиента, дней<input type="number" min={1} max={365} value={siteSettings.nicheSettings.retentionDays ?? 21} onChange={(event) => setSiteSettings({ ...siteSettings, nicheSettings: { ...siteSettings.nicheSettings, retentionDays: Number(event.target.value) } })} /></label>
            <label>Адрес и инструкция<textarea rows={3} value={siteSettings.nicheSettings.addressInfo ?? ''} onChange={(event) => setSiteSettings({ ...siteSettings, nicheSettings: { ...siteSettings.nicheSettings, addressInfo: event.target.value } })} /></label>
            <button id="onboarding-telegram-save" className="primary-button" onClick={() => void request<SiteSettings>('/admin/site', { method: 'PATCH', body: JSON.stringify({ templateName: siteSettings.templateName, themeConfig: siteSettings.themeConfig, nicheSettings: siteSettings.nicheSettings, ...(botTokenDraft ? { telegramBotToken: botTokenDraft } : {}), ...(maxBotTokenDraft ? { maxBotToken: maxBotTokenDraft } : {}) }) }).then((saved) => { setBotTokenDraft(''); setMaxBotTokenDraft(''); setSiteSettings(saved); setNotice('Настройки сайта сохранены') }).catch((error) => setNotice(error.message))}>Сохранить настройки</button>
          </div></article></section>}
        </div>
      </main>

      {selectedLead && <LeadDetails lead={selectedLead} onClose={() => setSelectedLead(null)} onStatus={changeStatus} onComplete={() => setCompletionLead(selectedLead)} onEditCompleted={() => setCompletionLead(selectedLead)} onDelete={removeLead} onSavePrice={saveLeadPrice} />}
      {manualLeadDraft && <ManualLeadForm initial={manualLeadDraft} leads={leads} onClose={() => setManualLeadDraft(null)} onSave={saveManualLead} />}
      {selectedClient && <ClientDetails client={selectedClient} blocked={matchingClientBlocks(selectedClient, blockedContacts).length > 0} blocking={blockingClientId === selectedClient.id} onToggleBlocked={() => void toggleClientBlock(selectedClient)} onClose={() => setSelectedClient(null)} onSaved={async (notes) => { try { await request(`/admin/clients/${selectedClient.id}`, { method: 'PATCH', body: JSON.stringify({ notes, clientIds: selectedClient.sourceIds ?? [selectedClient.id] }) }); setClients((current) => current.map((client) => client.id === selectedClient.id ? { ...client, notes } : client)); setSelectedClient((current) => current ? { ...current, notes } : current); setNotice('Заметки сохранены') } catch (error) { setNotice(error instanceof Error ? error.message : 'Не удалось сохранить заметки'); throw error } }} onCopy={(value) => { void navigator.clipboard.writeText(value).then(() => setNotice('Скопировано')).catch(() => setNotice('Не удалось скопировать')) }} />}
      {clientEditor && <ClientEditor onClose={() => setClientEditor(false)} onSaved={async () => { setClientEditor(false); await loadData(); setNotice('Клиент добавлен в CRM') }} />}
      {completionLead && <CompletionEditor lead={completionLead} templateId={templateId} editing={completionLead.status === 'COMPLETED'} onClose={() => setCompletionLead(null)} onSaved={(work) => completionLead.status === 'COMPLETED' ? saveCompletedWork(completionLead, work) : changeStatus(completionLead, 'COMPLETED', work)} />}
      {projectEditor !== false && <ProjectEditor project={projectEditor} templateId={templateId} onClose={() => setProjectEditor(false)} onSaved={async () => { setProjectEditor(false); await loadData(); setNotice(templateId === 'manicure' ? 'Работа сохранена' : templateId === 'cafe' ? 'Позиция меню сохранена' : 'Объект сохранен') }} />}
      {newsEditor !== false && <NewsEditor item={newsEditor} templateId={templateId} onClose={() => setNewsEditor(false)} onSaved={async () => { setNewsEditor(false); await loadData(); setNotice('Публикация сохранена') }} />}
      {workTypeEditor !== false && <WorkTypeEditor workType={workTypeEditor} onClose={() => setWorkTypeEditor(false)} onSaved={async () => { setWorkTypeEditor(false); await loadData(); setNotice('Тип работ сохранен') }} />}
      {manicureServiceEditor !== false && <ManicureServiceEditor service={manicureServiceEditor} onClose={() => setManicureServiceEditor(false)} onSaved={async () => { setManicureServiceEditor(false); await loadData(); setNotice('Услуга сохранена') }} />}
      {onboardingStep !== null && <>
        <div className="onboarding-backdrop" aria-hidden="true" />
        {spotlightRect && <div className="onboarding-spotlight" style={{ top: spotlightRect.top, left: spotlightRect.left, width: spotlightRect.width, height: spotlightRect.height }} aria-hidden="true" />}
        {popoverPosition && <aside className="onboarding-popover" role="dialog" aria-label="Интерактивное обучение" style={{ top: popoverPosition.top, left: popoverPosition.left }}>
          <div className="onboarding-progress"><span>Шаг {onboardingStep + 1} из {onboardingSteps.length}</span><div><i style={{ width: `${((onboardingStep + 1) / onboardingSteps.length) * 100}%` }} /></div></div>
          <h2>{onboardingSteps[onboardingStep].title}</h2>
          <p>{onboardingSteps[onboardingStep].description}</p>
          <div className="onboarding-actions">
            <button type="button" className="onboarding-skip" onClick={finishOnboarding}>Пропустить</button>
            <div>
              <button type="button" className="onboarding-back" disabled={onboardingStep === 0} onClick={() => advanceOnboarding(-1)}><ArrowLeft size={15} />Назад</button>
              <button type="button" className="onboarding-next" onClick={() => advanceOnboarding(1)}>{onboardingStep === onboardingSteps.length - 1 ? 'Готово' : 'Далее'}<ArrowRight size={15} /></button>
            </div>
          </div>
        </aside>}
      </>}
    </div>
  )
}

function SummaryCard({ label, detail, value, icon, tone, active, onClick }: { label: string; detail: string; value: number; icon: React.ReactNode; tone: string; active: boolean; onClick: () => void }) {
  return <button type="button" className={`summary-card ${active ? 'active' : ''}`} onClick={onClick} aria-pressed={active}><span className={`summary-icon ${tone}`}>{icon}</span><span className="summary-label">{label}</span><strong>{value}</strong><span className="summary-foot">{detail}</span></button>
}

function StatusBadge({ status }: { status: Status }) {
  return <span className={`status-badge status-${status.toLowerCase()}`}><i />{statusNames[status]}</span>
}

function BookingStatusBadge({ lead }: { lead: Lead }) {
  if (!lead.appointmentSlot) return null
  if (lead.bookingStatus === 'CONFIRMED') return <span className="booking-status-badge">Запись подтверждена</span>
  if (lead.bookingStatus === 'PENDING') return <span className="booking-status-badge pending">Ожидает подтверждения</span>
  return null
}

function ClientSummaryCard({ client, blocked = false, onOpen }: { client: Client; blocked?: boolean; onOpen: () => void }) {
  const latestLead = client.leads[0]
  const username = client.telegramUsername || latestLead?.telegramUsername
  const maxContact = client.maxUsername || latestLead?.maxUsername
  const aliasCount = new Set([...client.phoneAliases, ...client.usernameAliases, ...(client.maxAliases ?? [])].map((alias) => alias.name.toLocaleLowerCase('ru-RU'))).size
  const extraNameCount = aliasCount - 1
  const extraNameWord = extraNameCount % 10 === 1 && extraNameCount % 100 !== 11 ? 'имя' : extraNameCount % 10 >= 2 && extraNameCount % 10 <= 4 && (extraNameCount % 100 < 12 || extraNameCount % 100 > 14) ? 'имени' : 'имён'
  return <article className={`crm-client-card ${blocked ? 'is-blocked' : ''}`} onClick={onOpen} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen() } }} tabIndex={0} role="button" aria-label={`Открыть профиль клиента ${client.name}`}>
    <div className="crm-card-topline"><span className="crm-card-avatar">{client.name.slice(0, 1).toLocaleUpperCase('ru-RU')}</span><span className="crm-card-visits"><Heart size={13} /> {client.leads.length} {client.leads.length === 1 ? 'визит' : 'визитов'}</span></div>
    <div className="crm-card-name-row"><h2>{client.name}</h2>{blocked && <span className="crm-blocked-badge">Заблокирован</span>}{aliasCount > 1 && <span className="crm-alias-badge">+{extraNameCount} {extraNameWord}</span>}</div>
    <div className="crm-card-contacts">{client.phone ? <a href={`tel:${client.phone.replace(/[^+\d]/g, '')}`} onClick={(event) => event.stopPropagation()}>{client.phone}</a> : <span>Телефон не указан</span>}{username && <a href={`https://t.me/${username.replace(/^@+/, '')}`} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>@{username.replace(/^@+/, '')}</a>}{maxContact && (maxContact.startsWith('@') ? <a href={`https://max.ru/${maxContact.slice(1)}`} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>{maxContact}</a> : <span>MAX {maxContact}</span>)}</div>
    <div className="crm-card-metrics"><div><small>Общий LTV</small><strong>{new Intl.NumberFormat('ru-RU').format(Number(client.totalSpent))} ₽</strong></div><div><small>Последняя запись</small><strong>{latestLead ? latestLead.appointmentSlot ? formatAppointment(latestLead.appointmentSlot) : formatDate(latestLead.createdAt) : 'Пока нет'}</strong></div></div>
    <div className="crm-card-bottom"><span>{latestLead ? statusNames[latestLead.status] : 'Новый клиент'}</span><span className="crm-open-profile">Профиль <ArrowUpRight size={15} /></span></div>
  </article>
}

function ClientDetails({ client, blocked, blocking, onToggleBlocked, onClose, onSaved, onCopy }: { client: Client; blocked: boolean; blocking: boolean; onToggleBlocked: () => void; onClose: () => void; onSaved: (notes: string) => Promise<void>; onCopy: (value: string) => void }) {
  const [notes, setNotes] = useState(client.notes)
  const [saving, setSaving] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', closeOnEscape)
    document.body.classList.add('has-open-modal')
    closeRef.current?.focus()
    return () => { document.removeEventListener('keydown', closeOnEscape); document.body.classList.remove('has-open-modal') }
  }, [onClose])
  const username = client.telegramUsername || client.leads.find((lead) => lead.telegramUsername)?.telegramUsername
  const maxContact = client.maxUsername || client.leads.find((lead) => lead.maxUsername)?.maxUsername
  const phone = client.phone?.trim() ?? ''
  const saveNotes = async () => { setSaving(true); try { await onSaved(notes) } catch { /* the application reports the save error */ } finally { setSaving(false) } }
  const renderAliases = (title: string, aliases: ClientAlias[]) => <section className="crm-detail-subcard"><h3>{title}</h3>{aliases.length ? <div className="crm-alias-list">{aliases.map((alias) => <span className="crm-alias-item" key={alias.name}><strong>{alias.name}</strong><small>{alias.count} {alias.count === 1 ? 'заявка' : 'заявок'} · {formatDate(alias.latestAt)}</small></span>)}</div> : <p className="crm-muted">Совпадений по этому контакту не найдено</p>}</section>
  return <div className="modal-backdrop crm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="crm-detail-modal" role="dialog" aria-modal="true" aria-labelledby="crm-detail-title"><header className="crm-detail-header"><div><span className="page-kicker">КЛИЕНТСКИЙ ПРОФИЛЬ</span><h2 id="crm-detail-title">{client.name}</h2><p>{client.leads.length} {client.leads.length === 1 ? 'запись в истории' : 'записей в истории'}</p></div><div className="crm-detail-header-actions"><button type="button" className={`secondary-button crm-block-action ${blocked ? 'is-blocked' : ''}`} disabled={blocking} onClick={onToggleBlocked}>{blocking ? <LoaderCircle className="spin" size={15} /> : blocked ? <Check size={15} /> : <ShieldCheck size={15} />}{blocking ? 'Сохраняем…' : blocked ? 'Разблокировать' : 'Заблокировать'}</button><button ref={closeRef} className="icon-button crm-close-button" onClick={onClose} aria-label="Закрыть профиль"><X size={18} /></button></div></header>
    <div className="crm-detail-content"><section className="crm-detail-hero"><div className="crm-detail-contact-list">{phone ? <div><span>Телефон</span><a href={`tel:${phone.replace(/[^+\d]/g, '')}`}>{phone}</a><button onClick={() => onCopy(phone)} aria-label="Скопировать телефон"><Copy size={14} /></button></div> : <div><span>Телефон</span><strong>Не указан</strong></div>}{username && <div><span>Telegram</span><a href={`https://t.me/${username.replace(/^@+/, '')}`} target="_blank" rel="noreferrer">@{username.replace(/^@+/, '')}</a><button onClick={() => onCopy(`@${username.replace(/^@+/, '')}`)} aria-label="Скопировать username"><Copy size={14} /></button></div>}{maxContact && <div><span>MAX</span>{maxContact.startsWith('@') ? <a href={`https://max.ru/${maxContact.slice(1)}`} target="_blank" rel="noreferrer">{maxContact}</a> : <strong>{maxContact}</strong>}<button onClick={() => onCopy(maxContact)} aria-label="Скопировать MAX-контакт"><Copy size={14} /></button></div>}</div><div className="crm-detail-stats"><div><small>Общий LTV</small><strong>{new Intl.NumberFormat('ru-RU').format(Number(client.totalSpent))} ₽</strong></div><div><small>Записей</small><strong>{client.leads.length}</strong></div><div><small>Последний визит</small><strong>{client.leads[0] ? client.leads[0].appointmentSlot ? formatAppointment(client.leads[0].appointmentSlot) : formatDate(client.leads[0].createdAt) : 'Пока нет'}</strong></div></div></section>
    <div className="crm-detail-grid"><div className="crm-detail-subcard crm-aliases-card"><div className="crm-section-title"><span className="crm-section-icon"><Heart size={16} /></span><h3>Связанные имена и совпадения</h3></div>{renderAliases('Другие имена с этим номером телефона', client.phoneAliases.filter((alias) => alias.name.toLocaleLowerCase('ru-RU') !== client.name.toLocaleLowerCase('ru-RU')))}{username && renderAliases(`Другие имена с @${username.replace(/^@+/, '')}`, client.usernameAliases.filter((alias) => alias.name.toLocaleLowerCase('ru-RU') !== client.name.toLocaleLowerCase('ru-RU')))}{maxContact && renderAliases(`Другие имена с MAX ${maxContact}`, client.maxAliases ?? [])}</div>
      <section className="crm-detail-subcard crm-notes-card"><div className="crm-section-title"><span className="crm-section-icon"><Pencil size={15} /></span><h3>Заметки мастера</h3></div><label className="crm-notes-field"><span className="sr-only">Заметки мастера</span><textarea rows={5} maxLength={5000} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Добавьте важные детали и предпочтения клиента…" /></label><div className="crm-notes-actions"><small>{notes.length} / 5000</small><button className="primary-button" onClick={() => void saveNotes()} disabled={saving}>{saving ? 'Сохраняем…' : 'Сохранить заметки'}</button></div></section>
      <section className="crm-detail-subcard crm-history-card"><div className="crm-section-title"><span className="crm-section-icon"><ClipboardList size={16} /></span><h3>История визитов и записей</h3><span className="crm-history-total">{client.leads.length}</span></div>{client.leads.length ? client.leads.map((lead) => <article className="crm-detail-visit" key={lead.id}><span className="crm-visit-marker" /><div className="crm-visit-content"><div className="crm-visit-head"><strong>{lead.appointmentSlot ? formatAppointment(lead.appointmentSlot) : formatDate(lead.createdAt)}</strong><StatusBadge status={lead.status} /></div><p>{lead.service}</p><div className="crm-visit-meta"><span>{lead.name ? `Имя в заявке: ${lead.name}` : 'Имя не указано'}</span><span>{lead.totalPrice ? `${new Intl.NumberFormat('ru-RU').format(Number(lead.totalPrice))} ₽` : lead.estimate ? `${new Intl.NumberFormat('ru-RU').format(Number(lead.estimate))} ₽` : 'Стоимость не указана'}</span></div></div></article>) : <p className="crm-muted">Записей пока нет</p>}</section>
    </div></div>
  </section></div>
}

function LoginScreen({ username, password, setUsername, setPassword, onSubmit, onPasswordReset, busy }: {
  username: string; password: string; setUsername: (value: string) => void; setPassword: (value: string) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void; onPasswordReset: () => void; busy: boolean
}) {
  return <main className="login-screen"><section className="login-visual" aria-label="Панель управления сайтом"><div className="login-visual-mark"><span><LayoutDashboard size={18} /></span><div><strong>ПАНЕЛЬ УПРАВЛЕНИЯ</strong><small>ВАШ САЙТ · В ОДНОМ МЕСТЕ</small></div></div><div className="login-orbit login-orbit-one" /><div className="login-orbit login-orbit-two" /><div className="login-visual-copy"><span className="login-eyebrow">РАБОЧЕЕ ПРОСТРАНСТВО</span><h2>Всё важное<br />под рукой.</h2><p>Заявки, материалы и настройки сайта — в одной понятной панели.</p><div className="login-visual-tags"><span>Заявки</span><span>Контент</span><span>Настройки</span></div></div><div className="login-visual-foot">ЛИЧНЫЙ ДОСТУП · ЗАЩИЩЁННАЯ СЕССИЯ</div></section><section className="login-panel"><div className="login-form-wrap"><span className="login-eyebrow">ВХОД В АДМИН-ПАНЕЛЬ</span><h1>С возвращением.</h1><p>Введите данные администратора, чтобы продолжить.</p><form onSubmit={onSubmit}><label>Логин<input required autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Имя пользователя" /></label><label>Пароль<input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Ваш пароль" /></label><button className="primary-button login-submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <ShieldCheck size={17} />}{busy ? 'Проверяем…' : 'Войти в панель'}</button></form><button type="button" className="login-reset-button" disabled={busy} onClick={onPasswordReset}>Сбросить пароль</button><div className="login-footer"><ShieldCheck size={15} /> Доступ защищён · Сессия ограничена по времени</div></div></section></main>
}

function PasswordResetScreen({ token, onComplete, onCancel }: {
  token: string
  onComplete: (values: { token: string; password: string; username?: string }) => Promise<void>
  onCancel: () => void
}) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (password !== confirmation) {
      setError('Пароли не совпадают.')
      return
    }
    setBusy(true)
    try { await onComplete({ token, password, ...(username.trim() ? { username: username.trim() } : {}) }) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось обновить данные') }
    finally { setBusy(false) }
  }
  return <main className="login-screen">
    <section className="login-visual" aria-label="Восстановление доступа">
      <div className="login-visual-mark"><span><ShieldCheck size={18} /></span><div><strong>ЗАЩИЩЁННЫЙ ДОСТУП</strong><small>ВОССТАНОВЛЕНИЕ УЧЁТНОЙ ЗАПИСИ</small></div></div>
      <div className="login-visual-copy"><span className="login-eyebrow">ОДНОРАЗОВАЯ ССЫЛКА</span><h2>Верните<br />доступ.</h2><p>Ссылка действует 15 минут и может быть использована только один раз.</p></div>
    </section>
    <section className="login-panel">
      <div className="login-form-wrap">
        <span className="login-eyebrow">НОВЫЙ ПАРОЛЬ</span><h1>Обновите доступ.</h1><p>Создайте новый пароль. Логин можно оставить прежним.</p>
        <form onSubmit={(event) => void submit(event)}>
          <label>Новый пароль<input required type="password" autoComplete="new-password" minLength={12} maxLength={128} pattern="(?:[A-Za-z0-9_]|-)+" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Не менее 12 символов" /></label>
          <label>Повторите пароль<input required type="password" autoComplete="new-password" minLength={12} maxLength={128} pattern="(?:[A-Za-z0-9_]|-)+" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder="Введите пароль ещё раз" /></label>
          <label>Новый логин <span className="login-reset-optional">необязательно</span><input autoComplete="username" minLength={3} maxLength={64} pattern="(?:[A-Za-z0-9_]|-)+" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Оставьте пустым, чтобы не менять" /></label>
          <small className="login-reset-help">Используйте латинские буквы, цифры, _ или -. Пароль: от 12 символов, латиница, цифры, _ или -.</small>
          {error && <p className="login-error" role="alert">{error}</p>}
          <button className="primary-button login-submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <ShieldCheck size={17} />}{busy ? 'Обновляем…' : 'Сохранить новый пароль'}</button>
        </form>
        <button type="button" className="login-reset-button" disabled={busy} onClick={onCancel}>Вернуться ко входу</button>
        <div className="login-footer"><ShieldCheck size={15} /> После смены пароля старые сессии будут завершены</div>
      </div>
    </section>
  </main>
}

function ClientEditor({ onClose, onSaved }: { onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [draft, setDraft] = useState({ name: '', phone: '', telegramUsername: '', maxUsername: '', notes: '' })
  const [saving, setSaving] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      await request('/admin/clients', { method: 'POST', body: JSON.stringify(draft) })
      await onSaved()
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Не удалось добавить клиента', 'error')
    } finally {
      setSaving(false)
    }
  }

  return <EditorModal title="Добавить клиента" eyebrow="КЛИЕНТСКАЯ БАЗА" onClose={onClose}>
    <form className="editor-form" onSubmit={submit}>
      <p className="crm-form-note">Имя и телефон обязательны. Telegram, MAX и заметки можно добавить позже.</p>
      <label>Имя клиента<input required minLength={2} maxLength={100} autoComplete="name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <label>Телефон<input required type="tel" minLength={7} maxLength={32} autoComplete="tel" value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} placeholder="+7 (999) 123-45-67" /></label>
      <div className="form-two">
        <label>Telegram, необязательно<input maxLength={512} value={draft.telegramUsername} onChange={(event) => setDraft({ ...draft, telegramUsername: event.target.value })} placeholder="@username или t.me/username" /></label>
        <label>MAX, необязательно<input maxLength={512} value={draft.maxUsername} onChange={(event) => setDraft({ ...draft, maxUsername: event.target.value })} placeholder="@username или номер телефона" /></label>
      </div>
      <label>Заметки<textarea rows={3} maxLength={5000} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder="Предпочтения и важные детали" /></label>
      <EditorActions onClose={onClose} saving={saving} />
    </form>
  </EditorModal>
}

function LeadDetails({ lead, onClose, onStatus, onComplete, onEditCompleted, onDelete, onSavePrice }: { lead: Lead; onClose: () => void; onStatus: (lead: Lead, status: Status) => void; onComplete: () => void; onEditCompleted: () => void; onDelete: (lead: Lead) => void; onSavePrice: (lead: Lead, totalPrice: number, reason: string) => Promise<boolean> }) {
  const telegram = lead.telegramUsername?.replace(/^@+/, '')
  const [price, setPrice] = useState(String(lead.totalPrice ?? lead.estimate ?? ''))
  const [priceReason, setPriceReason] = useState(lead.priceChangeReason ?? '')
  const [savingPrice, setSavingPrice] = useState(false)
  const priceChanged = Number(price) !== Number(lead.totalPrice ?? 0)
  async function submitPrice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = Number(price)
    if (!Number.isFinite(value) || value < 0) return notify('Введите корректную стоимость', 'error')
    setSavingPrice(true)
    try { if (await onSavePrice(lead, value, priceReason.trim())) setPriceReason(priceReason.trim()) }
    finally { setSavingPrice(false) }
  }
  return <div className="drawer-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><aside className="lead-drawer">
    <header><button className="back-button" onClick={onClose}><ArrowLeft size={17} />К списку</button><div className="drawer-header-actions"><button className="delete-action" title="Удалить заявку" aria-label={`Удалить заявку от ${lead.name}`} onClick={() => onDelete(lead)}><Trash2 size={17} /></button><button className="icon-button" onClick={onClose} aria-label="Закрыть"><X size={18} /></button></div></header>
    <span className="page-kicker">ОБРАЩЕНИЕ · {lead.id.slice(-7).toUpperCase()}</span><h2>{lead.name}</h2><StatusBadge status={lead.status} /><BookingStatusBadge lead={lead} />
    {(lead.discountPercent ?? 0) > 0 && <span className="discount-badge">Скидка {lead.discountPercent}% · Новый клиент</span>}
    <div className="lead-data">
      <label>Телефон<a href={`tel:${lead.phone.replace(/[^+\d]/g, '')}`}>{lead.phone}<ArrowUpRight size={15} /></a></label>
      {telegram && <label>Telegram<a href={`https://t.me/${encodeURIComponent(telegram)}`} target="_blank" rel="noreferrer">@{telegram}<ArrowUpRight size={15} /></a></label>}
      {lead.maxUsername && <label>MAX<strong>{lead.maxUsername}</strong></label>}
      <label>Интересующая услуга<strong>{lead.service}</strong></label>
      {lead.appointmentSlot && <label>Запись<strong>{formatAppointment(lead.appointmentSlot)} · МСК</strong></label>}
      {lead.quantity !== null && lead.unit && <label>Объем<strong>{lead.quantity} {lead.unit}</strong></label>}
      {lead.estimate !== null && <label>Предварительная стоимость<strong>{new Intl.NumberFormat('ru-RU').format(lead.estimate)} ₽</strong></label>}
      {lead.totalPrice !== null && lead.totalPrice !== undefined && <label>Итоговая стоимость<strong>{new Intl.NumberFormat('ru-RU').format(Number(lead.totalPrice))} ₽</strong></label>}
      {lead.priceChangeReason && <label>Причина изменения стоимости<p>{lead.priceChangeReason}</p></label>}
      <label>Получена<strong>{formatDate(lead.createdAt)}</strong></label>
      <label>Описание задачи<p>{lead.message || 'Клиент не оставил комментарий.'}</p></label>
    </div>
    <form className="lead-price-form" onSubmit={(event) => void submitPrice(event)}>
      <header className="lead-price-heading"><span className="lead-price-mark">₽</span><div><strong>Стоимость после визита</strong><small>Уточните сумму и сохраните причину изменения.</small></div></header>
      <label className="lead-price-field"><span>Итоговая сумма</span><span className="lead-price-input-wrap"><input aria-label="Итоговая сумма" required type="number" min="0" max="99999999.99" step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} /><span>₽</span></span></label>
      <label className="lead-price-field"><span>Что повлияло на стоимость{priceChanged ? ' · обязательно' : ''}</span><textarea required={priceChanged} rows={3} maxLength={1000} value={priceReason} onChange={(event) => setPriceReason(event.target.value)} placeholder="Например: добавлен дизайн или снятие покрытия" /></label>
      <button className="lead-price-save" type="submit" disabled={savingPrice}>{savingPrice ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}{savingPrice ? 'Сохраняем…' : 'Сохранить стоимость'}</button>
    </form>
    {lead.status === 'NEW' && <div className="drawer-actions"><span>Действия по заявке</span><button className="status-action accept" onClick={() => onStatus(lead, 'IN_WORK')}><Check size={17} />Принять в работу</button><button className="status-action reject" onClick={() => onStatus(lead, 'REJECTED')}><X size={16} />Отклонить заявку</button></div>}
    {lead.status === 'IN_WORK' && <div className="drawer-actions"><span>Заявка в работе</span><button className="status-action complete" onClick={onComplete}><Check size={17} />Завершить и опубликовать работу</button></div>}
    {lead.status === 'REJECTED' && <div className="drawer-terminal-note">Заявка отклонена и закрыта. Изменение статуса недоступно.</div>}
    {lead.status === 'COMPLETED' && <div className="drawer-actions"><span>Заявка завершена</span><button className="status-action complete" onClick={onEditCompleted}><Pencil size={16} />Редактировать данные работы</button></div>}
    {lead.completedProject && <div className="completed-project-details"><strong>{lead.completedProject.title}</strong><span>Место: {lead.completedProject.location}</span><span>Срок: {lead.completedProject.duration}</span><p>{lead.completedProject.description}</p><img src={lead.completedProject.imageUrl} alt={lead.completedProject.title} /></div>}
  </aside></div>
}

function CompletionEditor({ lead, templateId, editing, onClose, onSaved }: { lead: Lead; templateId: LandingPageDraft['settings']['templateId']; editing: boolean; onClose: () => void; onSaved: (work: CompletedWork) => boolean | Promise<boolean> }) {
  const isManicure = templateId === 'manicure'
  const isCafe = templateId === 'cafe'
  const isAtelier = templateId === 'atelier'
  const [draft, setDraft] = useState<CompletedWork & { priceText: string }>({ title: lead.completedProject?.title ?? lead.service, description: lead.completedProject?.description ?? '', location: lead.completedProject?.location ?? (isManicure ? 'Портфолио мастера' : isCafe ? 'Меню' : ''), duration: lead.completedProject?.duration ?? '', imageUrl: lead.completedProject?.imageUrl ?? '', priceText: lead.completedProject?.price?.toString() ?? '' })
  const setError = (message: string) => { if (message) notify(message, 'error') }
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const { priceText, ...work } = draft
      await onSaved({ ...work, ...(isCafe ? { price: priceText ? Number(priceText) : null } : {}) })
    } finally { setSaving(false) }
  }

  const modalTitle = editing ? (isManicure ? 'Редактировать работу мастера' : isCafe ? 'Редактировать позицию меню' : isAtelier ? 'Редактировать проект бюро' : 'Редактировать завершенную заявку') : (isManicure ? 'Добавить работу в портфолио' : isCafe ? 'Добавить позицию в меню' : isAtelier ? 'Завершить проект' : 'Завершить заявку')
  return <EditorModal title={modalTitle} onClose={onClose}><form className="editor-form" onSubmit={submit}>
    <p className="completion-lead">{lead.name} · {lead.service}</p>
    <label>{isManicure ? 'Название услуги или работы' : isCafe ? 'Название позиции меню' : isAtelier ? 'Название проекта' : 'Название работы'}<input required minLength={2} maxLength={150} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
    <label>{isManicure ? 'Описание результата и использованной техники' : isCafe ? 'Состав или описание позиции' : isAtelier ? 'Описание проекта' : 'Описание проделанной работы'}<textarea required minLength={2} maxLength={2000} rows={4} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
    {isCafe ? <label>Стоимость, ₽<input type="number" min="0" max="1000000" step="50" value={draft.priceText} onChange={(event) => setDraft({ ...draft, priceText: event.target.value })} /></label> : !isManicure && <div className="form-two"><label>{isAtelier ? 'Город или адрес проекта' : 'Где проводились работы'}<input required minLength={2} maxLength={150} value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} /></label><label>{isAtelier ? 'Срок проекта' : 'Срок выполнения'}<input required maxLength={100} placeholder={isAtelier ? 'Например, 2 месяца' : 'Например, 3 недели'} value={draft.duration} onChange={(event) => setDraft({ ...draft, duration: event.target.value })} /></label></div>}
    <ImageField url={draft.imageUrl} setUrl={(imageUrl) => setDraft({ ...draft, imageUrl })} label={isManicure ? 'Фото работы' : isCafe ? 'Фото позиции' : isAtelier ? 'Фотография проекта' : 'Фотография'} />
    
    <EditorActions onClose={onClose} saving={saving} />
  </form></EditorModal>
}

function WorkTypeEditor({ workType, onClose, onSaved }: { workType: WorkType | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [draft, setDraft] = useState({ title: workType?.title ?? '', unit: workType?.unit ?? 'м²', pricePerUnit: workType?.pricePerUnit ?? 0, sortOrder: workType?.sortOrder ?? 0, enabled: workType?.enabled ?? true })
  const setError = (message: string) => { if (message) notify(message, 'error') }
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      await request(`/admin/work-types${workType ? `/${workType.id}` : ''}`, {
        method: workType ? 'PATCH' : 'POST',
        body: JSON.stringify({ ...draft, pricePerUnit: Number(draft.pricePerUnit), sortOrder: Number(draft.sortOrder) }),
      })
      await onSaved()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось сохранить тип работ') }
    finally { setSaving(false) }
  }

  return <EditorModal title={workType ? 'Изменить тип работ' : 'Новый тип работ'} onClose={onClose}><form className="editor-form" onSubmit={submit}>
    <label>Название<input required minLength={2} maxLength={100} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Например, монтаж водостока" /></label>
    <div className="form-two"><label>Единица измерения<input required list="worktype-units" maxLength={20} value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value })} placeholder="м², м³, пог. м, шт." /><datalist id="worktype-units"><option value="м²" /><option value="м³" /><option value="пог. м" /><option value="шт." /></datalist></label><label>Цена за единицу, ₽<input required type="number" min="0" max="100000000" step="0.01" value={draft.pricePerUnit} onChange={(event) => setDraft({ ...draft, pricePerUnit: Number(event.target.value) })} /></label></div>
    <label>Порядок показа<input type="number" min="0" max="10000" value={draft.sortOrder} onChange={(event) => setDraft({ ...draft, sortOrder: Number(event.target.value) })} /></label>
    <label className="check-field"><input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />Показывать на лендинге и в форме заявки</label>
    
    <EditorActions onClose={onClose} saving={saving} />
  </form></EditorModal>
}

function ManicureServiceEditor({ service, onClose, onSaved }: { service: ManicureService | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [draft, setDraft] = useState({ title: service?.title ?? '', description: service?.description ?? '', price: Number(service?.price ?? 0), durationMinutes: service?.durationMinutes ?? 60, isAddon: service?.isAddon ?? false, sortOrder: service?.sortOrder ?? 0, enabled: service?.enabled ?? true })
  const setError = (message: string) => { if (message) notify(message, 'error') }
  const [saving, setSaving] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError('')
    try {
      await request(`/admin/manicure-services${service ? `/${service.id}` : ''}`, { method: service ? 'PATCH' : 'POST', body: JSON.stringify({ ...draft, price: Number(draft.price), sortOrder: Number(draft.sortOrder) }) })
      await onSaved()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось сохранить услугу') }
    finally { setSaving(false) }
  }
  return <EditorModal title={service ? 'Изменить услугу' : 'Новая услуга'} onClose={onClose}><form className="editor-form" onSubmit={submit}>
    <label>Название<input required minLength={2} maxLength={100} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Например, маникюр с покрытием" /></label>
    <label>Описание<textarea rows={3} maxLength={500} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
    <div className="form-two"><label>Стоимость, ₽<input required type="number" min="0" max="1000000" step="50" value={draft.price} onChange={(event) => setDraft({ ...draft, price: Number(event.target.value) })} /></label><label>Длительность, минут<input required type="number" min="5" max="600" step="5" value={draft.durationMinutes} onChange={(event) => setDraft({ ...draft, durationMinutes: Number(event.target.value) })} /></label></div>
    <label className="check-field"><input type="checkbox" checked={draft.isAddon} onChange={(event) => setDraft({ ...draft, isAddon: event.target.checked })} />Дополнительная опция, а не основная услуга</label>
    <label>Порядок показа<input type="number" min="0" max="10000" value={draft.sortOrder} onChange={(event) => setDraft({ ...draft, sortOrder: Number(event.target.value) })} /></label>
    <label className="check-field"><input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />Показывать в форме записи</label>
    
    <EditorActions onClose={onClose} saving={saving} />
  </form></EditorModal>
}

function ProjectEditor({ project, templateId, onClose, onSaved }: { project: Project | null; templateId: string; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const isManicure = templateId === 'manicure'
  const isCafe = templateId === 'cafe'
  const isAtelier = templateId === 'atelier'
  const [draft, setDraft] = useState({ title: project?.title ?? '', category: project?.category ?? (isManicure ? 'Дизайн ногтей' : isCafe ? 'Напиток' : ''), location: project?.location ?? '', area: project?.area?.toString() ?? '', price: project?.price?.toString() ?? '', imageUrl: project?.imageUrl ?? '', description: project?.description ?? '', duration: project?.duration ?? '', sortOrder: project?.sortOrder ?? 0, isPublished: project?.isPublished ?? false })
  const setError = (message: string) => { if (message) notify(message, 'error') }
  const [saving, setSaving] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError('')
    try {
      const payload = {
        ...draft,
        location: isManicure ? 'Портфолио мастера' : isCafe ? 'Меню' : draft.location,
        area: isManicure || isCafe || isAtelier ? null : draft.area ? Number(draft.area) : null,
        price: isCafe && draft.price ? Number(draft.price) : null,
        duration: isManicure || isCafe || isAtelier ? null : draft.duration,
        sortOrder: Number(draft.sortOrder),
      }
      await request(`/admin/projects${project ? `/${project.id}` : ''}`, { method: project ? 'PATCH' : 'POST', body: JSON.stringify(payload) })
      await onSaved()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Ошибка сохранения') } finally { setSaving(false) }
  }
  const modalTitle = project ? (isManicure ? 'Редактировать работу' : isCafe ? 'Редактировать позицию меню' : isAtelier ? 'Редактировать проект' : 'Изменить объект') : (isManicure ? 'Новая работа мастера' : isCafe ? 'Новая позиция меню' : isAtelier ? 'Новый проект бюро' : 'Новый объект')
  return <EditorModal title={modalTitle} onClose={onClose}><form className="editor-form" onSubmit={submit}>
    <label>{isCafe ? 'Название позиции' : isManicure ? 'Название работы или дизайна' : isAtelier ? 'Название проекта' : 'Название объекта'}<input required minLength={2} maxLength={150} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
    <div className="form-two"><label>{isCafe ? 'Категория меню' : isManicure ? 'Услуга или техника' : isAtelier ? 'Направление проекта' : 'Вид работ'}<input required value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} /></label>
      {!isManicure && !isCafe && <label>{isAtelier ? 'Город или адрес проекта' : 'Локация'}<input required value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} /></label>}
      {isCafe && <label>Стоимость, ₽<input type="number" min="0" max="1000000" step="50" value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} /></label>}
    </div>
    <label>{isManicure ? 'Описание работы' : isCafe ? 'Состав или описание позиции' : isAtelier ? 'Описание проекта' : 'Описание'}<textarea rows={3} maxLength={2000} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
    {!isManicure && !isCafe && <div className="form-two"><label>{isAtelier ? 'Срок проекта' : 'Срок выполнения'}<input maxLength={100} value={draft.duration} onChange={(event) => setDraft({ ...draft, duration: event.target.value })} /></label>{!isAtelier && <label>Площадь, м²<input type="number" min="1" value={draft.area} onChange={(event) => setDraft({ ...draft, area: event.target.value })} /></label>}</div>}
    <label>Порядок показа<input type="number" min="0" value={draft.sortOrder} onChange={(event) => setDraft({ ...draft, sortOrder: Number(event.target.value) })} /></label>
    <ImageField url={draft.imageUrl} setUrl={(imageUrl) => setDraft({ ...draft, imageUrl })} />
    <label className="check-field"><input type="checkbox" checked={draft.isPublished} onChange={(event) => setDraft({ ...draft, isPublished: event.target.checked })} />{isManicure ? 'Показывать в портфолио мастера' : isCafe ? 'Показывать в меню' : 'Показывать на сайте'}</label>
    <EditorActions onClose={onClose} saving={saving} />
  </form></EditorModal>
}

function NewsEditor({ item, templateId, onClose, onSaved }: { item: NewsPost | null; templateId: string; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [draft, setDraft] = useState({ title: item?.title ?? '', summary: item?.summary ?? '', body: item?.body ?? '', imageUrl: item?.imageUrl ?? '', publishedAt: item?.publishedAt ? new Date(item.publishedAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10), isPublished: item?.isPublished ?? false })
  const setError = (message: string) => { if (message) notify(message, 'error') }
  const [saving, setSaving] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError('')
    try {
      const payload = { ...draft, publishedAt: new Date(`${draft.publishedAt}T12:00:00.000Z`).toISOString() }
      await request(`/admin/news${item ? `/${item.id}` : ''}`, { method: item ? 'PATCH' : 'POST', body: JSON.stringify(payload) })
      await onSaved()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Ошибка сохранения') } finally { setSaving(false) }
  }
  const modalTitle = templateId === 'cafe' ? (item ? 'Изменить публикацию кофейни' : 'Новая публикация кофейни') : templateId === 'atelier' ? (item ? 'Изменить новость бюро' : 'Новая новость бюро') : (item ? 'Изменить новость со стройки' : 'Новая новость со стройки')
  return <EditorModal title={modalTitle} onClose={onClose}><form className="editor-form" onSubmit={submit}><label>{templateId === 'cafe' ? 'Название новости или события' : templateId === 'atelier' ? 'Заголовок новости бюро' : 'Заголовок новости'}<input required minLength={2} maxLength={150} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label><label>{templateId === 'cafe' ? 'Короткий анонс' : 'Краткое описание'}<textarea required rows={2} maxLength={500} value={draft.summary} onChange={(event) => setDraft({ ...draft, summary: event.target.value })} /></label><label>{templateId === 'cafe' ? 'Подробности' : 'Текст публикации'}<textarea rows={5} maxLength={10000} value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} /></label><label>Дата публикации<input type="date" required value={draft.publishedAt} onChange={(event) => setDraft({ ...draft, publishedAt: event.target.value })} /></label><ImageField url={draft.imageUrl} setUrl={(imageUrl) => setDraft({ ...draft, imageUrl })} optional /><label className="check-field"><input type="checkbox" checked={draft.isPublished} onChange={(event) => setDraft({ ...draft, isPublished: event.target.checked })} />Опубликовать на сайте</label><EditorActions onClose={onClose} saving={saving} /></form></EditorModal>
}

function ImageField({ url, setUrl, optional = false, label = 'Фотография' }: { url: string; setUrl: (value: string) => void; optional?: boolean; label?: string }) {
  const [uploading, setUploading] = useState(false)
  const setError = (message: string) => { if (message) notify(message, 'error') }
  async function upload(file?: File) {
    if (!file) return
    setUploading(true); setError('')
    try {
      const data = new FormData(); data.append('image', file)
      const result = await request<{ url: string }>('/admin/uploads', { method: 'POST', body: data })
      setUrl(result.url)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось загрузить фото') } finally { setUploading(false) }
  }
  return <div className="image-field"><label>{label} {optional && <span>(необязательно)</span>}<div className="image-input-row"><input placeholder="URL изображения" required={!optional} value={url} onChange={(event) => setUrl(event.target.value)} /><label className="upload-button" title="Загрузить фотографию">{uploading ? <LoaderCircle className="spin" size={17} /> : <FileImage size={17} />}<input type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={(event) => void upload(event.target.files?.[0])} /></label></div></label>{url && <img className="image-preview" src={url} alt="Предпросмотр" />}</div>
}

function EditorModal({ title, eyebrow = 'КОНТЕНТ САЙТА', onClose, children }: { title: string; eyebrow?: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section className="editor-modal" role="dialog" aria-modal="true" aria-labelledby="editor-modal-title"><header><div><span className="page-kicker">{eyebrow}</span><h2 id="editor-modal-title">{title}</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label="Закрыть"><X size={18} /></button></header>{children}</section></div>
}

function EditorActions({ onClose, saving }: { onClose: () => void; saving: boolean }) {
  return <div className="editor-actions"><button type="button" className="secondary-button" onClick={onClose}>Отмена</button><button className="primary-button" disabled={saving}>{saving ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}{saving ? 'Сохраняем…' : 'Сохранить'}</button></div>
}

function EmptyContent({ title, action, onClick }: { title: string; action: string; onClick: () => void }) {
  return <div className="content-empty"><FileText size={27} /><strong>{title}</strong><button className="primary-button" onClick={onClick}><Plus size={16} />{action}</button></div>
}

function formatRussianPhone(value: string) {
  const digits = value.replace(/\D/g, '').slice(0, 10)
  const area = digits.slice(0, 3)
  const prefix = digits.slice(3, 6)
  const middle = digits.slice(6, 8)
  const end = digits.slice(8, 10)
  return digits ? `+7${area ? ` (${area}${area.length === 3 ? ')' : ''}` : ''}${prefix ? ` ${prefix}` : ''}${middle ? `-${middle}` : ''}${end ? `-${end}` : ''}` : ''
}

function parseRussianPhone(value: string) {
  const digits = value.replace(/\D/g, '')
  const hasCountryPrefix = /^\s*\+7/.test(value)
  const nationalDigits = hasCountryPrefix || (digits.length === 11 && /^[78]/.test(digits)) ? digits.slice(1) : digits
  return nationalDigits.slice(0, 10)
}

function ManualLeadForm({ initial, leads, onClose, onSave }: { initial: ManualLeadDraft; leads: Lead[]; onClose: () => void; onSave: (payload: { name: string; phone: string; serviceIds: string[]; appointmentSlot: string; totalPrice: number; discountPercent: number; status: 'NEW' | 'IN_WORK'; message: string }) => Promise<void> }) {
  const [name, setName] = useState('')
  const [phoneDigits, setPhoneDigits] = useState('')
  const [services, setServices] = useState<ManicureService[]>([])
  const [scheduleLeads, setScheduleLeads] = useState(leads)
  const [primaryServiceId, setPrimaryServiceId] = useState('')
  const [addonServiceIds, setAddonServiceIds] = useState<string[]>([])
  const [date, setDate] = useState(initial.date)
  const [time, setTime] = useState(initial.time)
  const [discount, setDiscount] = useState('0')
  const [price, setPrice] = useState('')
  const [priceEdited, setPriceEdited] = useState(false)
  const [status, setStatus] = useState<'NEW' | 'IN_WORK'>('IN_WORK')
  const [message, setMessage] = useState('')
  const [suggestions, setSuggestions] = useState<Client[]>([])
  const [serviceError, setServiceError] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [touched, setTouched] = useState(false)
  const requestSequence = useRef(0)
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !saving) onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose, saving])
  useEffect(() => {
    void request<ManicureService[]>('/admin/manicure-services').then((items) => {
      const enabled = items.filter((item) => item.enabled)
      const primary = enabled.filter((item) => !item.isAddon)
      setServices(enabled)
      setPrimaryServiceId((current) => primary.some((item) => item.id === current) ? current : primary[0]?.id ?? '')
      setAddonServiceIds((current) => current.filter((id) => enabled.some((item) => item.id === id && item.isAddon)))
    }).catch((reason) => setServiceError(reason instanceof Error ? reason.message : 'Не удалось загрузить прайс'))
  }, [])
  useEffect(() => {
    void request<{ items: Lead[] }>('/admin/leads?page=1&pageSize=50').then((result) => setScheduleLeads(result.items)).catch(() => setScheduleLeads(leads))
  }, [date, leads])
  const query = phoneDigits.length >= 3 ? `+7${phoneDigits}` : name.trim().length >= 3 ? name.trim() : ''
  useEffect(() => {
    const sequence = ++requestSequence.current
    if (!query) { setSuggestions([]); return }
    const timer = window.setTimeout(() => {
      void request<Client[]>(`/admin/clients?${new URLSearchParams({ q: query })}`).then((items) => {
        if (requestSequence.current === sequence) setSuggestions(items.slice(0, 5))
      }).catch(() => { if (requestSequence.current === sequence) setSuggestions([]) })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [query])
  const serviceIds = [primaryServiceId, ...addonServiceIds].filter(Boolean)
  const chosen = services.filter((service) => serviceIds.includes(service.id))
  const duration = chosen.reduce((sum, service) => sum + service.durationMinutes, 0)
  const subtotal = chosen.reduce((sum, service) => sum + Number(service.price), 0)
  const discountPercent = Math.max(0, Math.min(100, Number(discount) || 0))
  const suggestedPrice = Math.round(subtotal * (1 - discountPercent / 100))
  useEffect(() => { if (!priceEdited) setPrice(String(suggestedPrice)) }, [suggestedPrice, priceEdited])
  const phoneValid = phoneDigits.length === 10
  const nameValid = name.trim().length >= 2
  const timeValid = /^(09|1\d|20):(00|30)$/.test(time)
  const priceValid = price !== '' && Number.isFinite(Number(price)) && Number(price) >= 0
  const startMinute = Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
  const overlap = scheduleLeads.some((lead) => {
    if (lead.appointmentSlot?.slice(0, 10) !== date || lead.status === 'REJECTED' || lead.bookingStatus === 'CANCELLED') return false
    const otherStart = Number(lead.appointmentSlot.slice(11, 13)) * 60 + Number(lead.appointmentSlot.slice(14, 16))
    return startMinute < otherStart + Math.max(30, lead.durationMinutes ?? 60) && startMinute + Math.max(30, duration) > otherStart
  })
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTouched(true)
    setError('')
    if (!nameValid || !phoneValid || !primaryServiceId || !date || !timeValid || !priceValid) return
    setSaving(true)
    try {
      await onSave({ name: name.trim(), phone: `+7${phoneDigits}`, serviceIds, appointmentSlot: `${date}T${time}`, totalPrice: Number(price), discountPercent, status, message: message.trim() })
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось создать запись') }
    finally { setSaving(false) }
  }
  function chooseClient(client: Client) {
    setName(client.name)
    setPhoneDigits((client.phone ?? '').replace(/\D/g, '').replace(/^7/, '').replace(/^8/, '').slice(-10))
    setSuggestions([])
  }
  return <div className="manual-lead-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="manual-lead-panel" role="dialog" aria-modal="true" aria-labelledby="manual-lead-title">
      <header className="manual-lead-header"><div><span className="page-kicker">НОВАЯ ЗАПИСЬ</span><h2 id="manual-lead-title">Добавить запись</h2><p>Обязательные поля отмечены <b>*</b></p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Закрыть"><X size={18} /></button></header>
      <form className="manual-lead-form" onSubmit={(event) => void submit(event)} noValidate>
        <div className="manual-lead-fields">
          <section className="manual-lead-section"><h3>Клиент</h3>
            <label className={`manual-field ${touched && !nameValid ? 'invalid' : ''}`}><span>Имя <b>*</b></span><input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Например, Анна" autoComplete="name" />{touched && !nameValid && <small>Введите имя клиента</small>}</label>
            <label className={`manual-field ${touched && !phoneValid ? 'invalid' : ''}`}><span>Телефон <b>*</b></span><input value={formatRussianPhone(phoneDigits)} onChange={(event) => setPhoneDigits(parseRussianPhone(event.target.value))} placeholder="+7 (___) ___-__-__" inputMode="tel" autoComplete="tel" aria-label="Телефон в формате +7" />{touched && !phoneValid && <small>Введите 10 цифр номера</small>}</label>
            {suggestions.length > 0 && <div className="manual-client-suggestions" aria-label="Найденные клиенты">{suggestions.map((client) => <button type="button" key={client.id} onClick={() => chooseClient(client)}><strong>{client.name}</strong><span>{client.phone}</span></button>)}</div>}
          </section>
          <section className="manual-lead-section"><h3>Услуги и стоимость <b>*</b></h3>{serviceError ? <p className="manual-form-error">{serviceError}</p> : services.length ? <>
            <h4 className="manual-service-group-title">Основная услуга</h4><div className="manual-service-list">{services.filter((service) => !service.isAddon).map((service) => <label key={service.id} className="manual-service-option"><input type="radio" name="manual-primary-service" required checked={primaryServiceId === service.id} onChange={() => { setPriceEdited(false); setPrimaryServiceId(service.id) }} /><span><strong>{service.title}</strong><small>{service.durationMinutes} мин.</small></span><b>{new Intl.NumberFormat('ru-RU').format(Number(service.price))} ₽</b></label>)}</div>
            <h4 className="manual-service-group-title manual-addon-title">Дополнительные услуги</h4><div className="manual-service-list">{services.filter((service) => service.isAddon).map((service) => <label key={service.id} className="manual-service-option"><input type="checkbox" checked={addonServiceIds.includes(service.id)} onChange={(event) => { setPriceEdited(false); setAddonServiceIds((current) => event.target.checked ? [...current, service.id] : current.filter((id) => id !== service.id)) }} /><span><strong>{service.title}</strong><small>{service.durationMinutes} мин.</small></span><b>{new Intl.NumberFormat('ru-RU').format(Number(service.price))} ₽</b></label>)}</div>
          </> : <p className="manual-muted">Загружаем услуги…</p>}{touched && !primaryServiceId && services.length > 0 && <p className="manual-form-error">Выберите основную услугу</p>}
            <div className="manual-price-grid"><label className="manual-field"><span>Скидка, %</span><input type="number" min="0" max="100" step="1" value={discount} onChange={(event) => { setPriceEdited(false); setDiscount(event.target.value) }} /></label><label className={`manual-field ${touched && !priceValid ? 'invalid' : ''}`}><span>Итого, ₽ <b>*</b></span><input type="number" min="0" step="1" value={price} onChange={(event) => { setPriceEdited(true); setPrice(event.target.value) }} />{touched && !priceValid && <small>Укажите итоговую стоимость</small>}</label></div>
            <div className="manual-total-row"><span>{chosen.length} {chosen.length === 1 ? 'услуга' : 'услуг'} · {duration} мин.</span><strong>{new Intl.NumberFormat('ru-RU').format(Number(price) || 0)} ₽</strong></div>
          </section>
          <section className="manual-lead-section"><h3>Дата и время</h3><div className="manual-date-grid"><label className={`manual-field ${touched && !date ? 'invalid' : ''}`}><span>Дата <b>*</b></span><input required type="date" value={date} onChange={(event) => setDate(event.target.value)} />{touched && !date && <small>Выберите дату</small>}</label><label className={`manual-field ${touched && !timeValid ? 'invalid' : ''}`}><span>Начало <b>*</b></span><input required type="time" min="09:00" max="20:30" step="1800" value={time} onChange={(event) => setTime(event.target.value)} />{touched && !timeValid && <small>Выберите время с шагом 30 минут, с 09:00 до 20:30</small>}</label></div>{overlap && <p className="manual-overlap-warning"><Info size={15} />Время пересекается с другой записью. Проверьте расписание.</p>}</section>
          <section className="manual-lead-section"><h3>Статус и заметка</h3><label className="manual-field"><span>Статус</span><select value={status} onChange={(event) => setStatus(event.target.value as 'NEW' | 'IN_WORK')}><option value="IN_WORK">В работе · подтверждена</option><option value="NEW">Ожидает ответа</option></select></label><label className="manual-field"><span>Комментарий мастера</span><textarea rows={3} maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Пожелания клиента или детали визита" /></label></section>
          {error && <p className="manual-form-error" role="alert">{error}</p>}
        </div>
        <footer className="manual-lead-footer"><button type="button" className="secondary-button" onClick={onClose} disabled={saving}>Отмена</button><button type="submit" className="primary-button" disabled={saving || Boolean(serviceError) || !services.length}>{saving ? <><LoaderCircle size={15} className="spin" />Создаём…</> : <><Check size={15} />Создать запись</>}</button></footer>
      </form>
    </section>
  </div>
}

export default App
