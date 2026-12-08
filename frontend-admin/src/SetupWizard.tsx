import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, ShieldCheck } from 'lucide-react'

type SetupValues = { templateId: 'manicure' | 'brows'; username: string; password: string; passwordConfirmation: string; telegramBotToken: string; maxBotToken: string; studioName: string; addressInfo: string; retentionDays: number }
type SetupPayload = Omit<SetupValues, 'passwordConfirmation'>
type TelegramSetupLink = { connectionUrl: string; expiresAt: string }
type TelegramSetupStatus = { connected: boolean; botTokenConfigured: boolean }
export default function SetupWizard({ onComplete, onCreateTelegramLink, onCheckTelegram }: {
  onComplete: (values: SetupPayload) => Promise<void>
  onCreateTelegramLink: (token: string) => Promise<TelegramSetupLink>
  onCheckTelegram: () => Promise<TelegramSetupStatus>
}) {
  const [step, setStep] = useState(1)
  const [values, setValues] = useState<SetupValues>({ templateId: 'manicure', username: '', password: '', passwordConfirmation: '', telegramBotToken: '', maxBotToken: '', studioName: '', addressInfo: '', retentionDays: 21 })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [telegramConnected, setTelegramConnected] = useState(false)
  const [telegramBotTokenConfigured, setTelegramBotTokenConfigured] = useState(false)
  const [telegramLink, setTelegramLink] = useState<TelegramSetupLink | null>(null)
  const [creatingTelegramLink, setCreatingTelegramLink] = useState(false)
  function change<K extends keyof SetupValues>(key: K, value: SetupValues[K]) { setValues((current) => ({ ...current, [key]: value })) }
  useEffect(() => {
    if (step !== 2 || telegramConnected) return
    let stopped = false
    let inFlight = false
    const check = async () => {
      if (stopped || inFlight) return
      inFlight = true
      try {
        const status = await onCheckTelegram()
        if (stopped) return
        setTelegramConnected(status.connected)
        setTelegramBotTokenConfigured(status.botTokenConfigured)
        if (status.connected) setError('')
      } catch (reason) {
        if (!stopped) setError(reason instanceof Error ? reason.message : 'Не удалось проверить подключение Telegram')
      } finally { inFlight = false }
    }
    void check()
    const timer = window.setInterval(() => void check(), 2500)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [step, telegramConnected, onCheckTelegram])
  async function createTelegramLink() {
    setError('')
    setCreatingTelegramLink(true)
    try {
      const link = await onCreateTelegramLink(values.telegramBotToken.trim())
      setTelegramLink(link)
      setTelegramBotTokenConfigured(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось создать ссылку подключения Telegram')
    } finally { setCreatingTelegramLink(false) }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (step === 1 && values.password !== values.passwordConfirmation) {
      setError('Пароли не совпадают. Проверьте оба поля.')
      return
    }
    if (step === 2 && !telegramConnected) {
      setError('Подключите Telegram администратора, чтобы продолжить настройку.')
      return
    }
    if (step < 3) { setStep((current) => current + 1); return }
    setBusy(true)
    const payload: SetupPayload = {
      templateId: values.templateId,
      username: values.username,
      password: values.password,
      telegramBotToken: values.telegramBotToken,
      maxBotToken: values.maxBotToken,
      studioName: values.studioName,
      addressInfo: values.addressInfo,
      retentionDays: values.retentionDays,
    }
    try { await onComplete(payload) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось завершить настройку') }
    finally { setBusy(false) }
  }
  return <main className="setup-wizard-screen"><header className="setup-wizard-header"><div className="setup-brand"><span><ShieldCheck size={18} /></span><div><strong>STUDIO / ADMIN</strong><small>ПЕРВОНАЧАЛЬНАЯ НАСТРОЙКА</small></div></div><div className="setup-secure"><i /> Данные сохраняются в вашем инстансе</div></header><div className="setup-wizard-layout"><aside className="setup-wizard-aside"><span className="login-eyebrow">НАЧНЁМ С ОСНОВ</span><h2>Ваше пространство<br />для работы.</h2><p>Пара шагов — и сайт студии будет готов принимать клиентов.</p><ol className="setup-step-list">{['Шаблон и доступ', 'Подключение Telegram', 'Данные студии'].map((label, index) => <li className={step === index + 1 ? 'current' : step > index + 1 ? 'done' : ''} key={label}><span>{step > index + 1 ? <Check size={15} /> : `0${index + 1}`}</span>{label}</li>)}</ol><div className="setup-aside-note">Настройки можно будет изменить в панели управления.</div></aside><section className="setup-wizard-panel"><div className="setup-panel-heading"><span className="login-eyebrow">ШАГ 0{step} / 03</span><div className="setup-progress"><i style={{ width: `${step / 3 * 100}%` }} /></div><h1>{step === 1 ? 'Выберите шаблон' : step === 2 ? 'Подключите Telegram' : 'Расскажите о студии'}</h1><p>{step === 1 ? 'Заполните отмеченные поля, чтобы создать защищённый доступ владельца.' : step === 2 ? 'Токен нужен для уведомлений о записях и связи с администратором.' : 'Укажите обязательное название; остальные сведения можно добавить позже.'}</p></div><form className="setup-wizard-form" onSubmit={submit}>
    {step === 1 && <><div className="setup-choice-group"><span className="setup-field-label">Направление студии <b className="setup-required">Обязательно</b></span><div className="setup-choice-options"><button type="button" className={`setup-choice ${values.templateId === 'manicure' ? 'selected' : ''}`} aria-pressed={values.templateId === 'manicure'} onClick={() => change('templateId', 'manicure')}><span className="setup-choice-art manicure-art"><i /><i /><i /></span><span><strong>Маникюр</strong><small>Уход, покрытие и онлайн-запись</small></span><b>{values.templateId === 'manicure' ? <Check size={15} /> : ''}</b></button><button type="button" className={`setup-choice ${values.templateId === 'brows' ? 'selected' : ''}`} aria-pressed={values.templateId === 'brows'} onClick={() => change('templateId', 'brows')}><span className="setup-choice-art brows-art"><i /><i /><i /></span><span><strong>Ресницы и брови</strong><small>Оформление и наращивание</small></span><b>{values.templateId === 'brows' ? <Check size={15} /> : ''}</b></button></div></div><div className="setup-fields-two"><label>Логин администратора <b className="setup-required">Обязательно</b><input required minLength={3} maxLength={64} pattern="(?:[A-Za-z0-9_]|-)+" autoComplete="username" value={values.username} onChange={(e) => change('username', e.target.value)} placeholder="Например, studio_admin" /><small className="setup-field-help">Используйте латинские буквы, цифры, _ или -.</small></label><label>Пароль администратора <b className="setup-required">Обязательно</b><input required type="password" minLength={12} maxLength={128} pattern="(?:[A-Za-z0-9_]|-)+" autoComplete="new-password" value={values.password} onChange={(e) => change('password', e.target.value)} placeholder="Не менее 12 символов" /><small className="setup-field-help">Латинские буквы, цифры, _ или -; сохраните пароль.</small></label><label>Повторите пароль <b className="setup-required">Обязательно</b><input required type="password" minLength={12} maxLength={128} pattern="(?:[A-Za-z0-9_]|-)+" autoComplete="new-password" value={values.passwordConfirmation} onChange={(e) => change('passwordConfirmation', e.target.value)} placeholder="Введите пароль ещё раз" /></label></div></>}
    {step === 2 && <><div className="setup-tip"><strong>Обязательный шаг: подключите Telegram</strong><span>В Telegram найдите <b>@BotFather</b>, создайте бота командой /newbot и вставьте токен. Затем откройте ссылку подключения и нажмите «Старт» в личном чате с ботом. Продолжить настройку можно только после привязки чата администратора.</span></div><label>Токен Telegram-бота <b className="setup-required">Обязательно</b><input required={!telegramBotTokenConfigured} disabled={telegramBotTokenConfigured || telegramConnected} type="password" autoComplete="off" value={values.telegramBotToken} onChange={(e) => change('telegramBotToken', e.target.value)} placeholder={telegramBotTokenConfigured ? 'Токен уже проверен и сохранён' : 'Вставьте токен от @BotFather'} /><small className="setup-field-help">{telegramBotTokenConfigured ? 'Токен проверен и хранится в настройках сайта.' : 'Токен проверится перед созданием ссылки. Не отправляйте его посторонним.'}</small></label><button type="button" className="setup-telegram-connect" disabled={creatingTelegramLink || telegramConnected} onClick={() => void createTelegramLink()}>{creatingTelegramLink ? 'Проверяем токен…' : telegramConnected ? 'Telegram подключён' : telegramLink ? 'Создать новую ссылку' : 'Проверить токен и создать ссылку'}</button>{telegramLink && !telegramConnected && <div className="setup-telegram-link"><a href={telegramLink.connectionUrl} target="_blank" rel="noreferrer">Открыть Telegram и нажать «Старт» <ArrowUpRight size={14} /></a><small>Ссылка действует до {new Date(telegramLink.expiresAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}. Вернитесь сюда после подключения — статус обновится автоматически.</small></div>}{telegramConnected && <p className="setup-telegram-connected" role="status"><Check size={16} /> Telegram администратора подключён. Можно продолжить.</p>}<label>Токен бота MAX <b className="setup-optional">Необязательно</b><input type="password" autoComplete="off" value={values.maxBotToken} onChange={(e) => change('maxBotToken', e.target.value)} placeholder="Можно добавить позже в настройках" /></label></>}
    {step === 3 && <><label>Название студии <b className="setup-required">Обязательно</b><input required minLength={2} maxLength={100} value={values.studioName} onChange={(e) => change('studioName', e.target.value)} placeholder="Например, Studio Sakura" /></label><label>Адрес и инструкция для визита <b className="setup-optional">Необязательно</b><textarea rows={3} maxLength={2000} value={values.addressInfo} onChange={(e) => change('addressInfo', e.target.value)} placeholder="Район, ориентир или как пройти" /></label><label>Интервал возврата клиентов, дней <b className="setup-optional">Необязательно</b><input type="number" min={1} max={365} value={values.retentionDays} onChange={(e) => change('retentionDays', Number(e.target.value))} /><small className="setup-field-help">Уже установлено значение 21 день — при необходимости измените его.</small></label></>}
    {error && <p className="setup-wizard-error" role="alert">{error}</p>}<div className="setup-actions">{step > 1 && <button type="button" className="setup-back" disabled={busy || creatingTelegramLink} onClick={() => setStep((current) => current - 1)}><ArrowLeft size={15} /> Назад</button>}<button className="setup-continue" disabled={busy || (step === 2 && !telegramConnected)}>{busy ? 'Сохраняем…' : step === 2 && !telegramConnected ? 'Сначала подключите Telegram' : step === 3 ? 'Завершить настройку' : 'Продолжить'} <ArrowRight size={16} /></button></div>
  </form><div className="setup-panel-foot"><ShieldCheck size={15} /> После сохранения откроется панель управления.</div></section></div></main>
}
