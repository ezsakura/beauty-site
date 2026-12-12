import { useEffect, useState, type FormEvent } from 'react'
import { BarChart3, CalendarDays, Download, LoaderCircle, Plus, ReceiptText, RefreshCw, Trash2, TrendingUp, Wallet, X } from 'lucide-react'

export type FinanceReport = {
  period: { month: number; year: number; days: number }
  revenue: number
  totalExpenses: number
  netProfit: number
  bookingCount: number
  averageCheck: number
  peakDay: { day: number; revenue: number; bookings: number } | null
  peakBookingsDay: { day: number; revenue: number; bookings: number } | null
  daily: Array<{ day: number; revenue: number; bookings: number }>
  dailyExpenses: Array<{ day: number; expenses: number }>
  expensesByCategory: Array<{ category: string; amount: number }>
  services: Array<{ title: string; bookings: number; revenue: number; sharePercent: number }>
  byHour: Array<{ hour: number; bookings: number }>
  byWeekday: Array<{ weekday: number; bookings: number }>
}

export type FinanceExpense = {
  id: string
  amount: number
  category: string
  description: string
  date: string
  createdAt: string
}

type Props = {
  loadReport: (month: number, year: number) => Promise<FinanceReport>
  loadExpenses: (month: number, year: number) => Promise<FinanceExpense[]>
  createExpense: (expense: { amount: number; category: string; description: string; date: string }) => Promise<FinanceExpense>
  deleteExpense: (id: string) => Promise<void>
}

const monthNames = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
const weekdayNames = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье']
const currencyFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

function getMoscowPeriod() {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Moscow', year: 'numeric', month: 'numeric' }).formatToParts(new Date())
  return {
    month: Number(parts.find((part) => part.type === 'month')?.value),
    year: Number(parts.find((part) => part.type === 'year')?.value),
  }
}

function formatCurrency(value: number) {
  return `${currencyFormat.format(value)} ₽`
}

function formatBookingCount(value: number) {
  const form = new Intl.PluralRules('ru-RU').select(value)
  return `${value} ${form === 'one' ? 'запись' : form === 'few' ? 'записи' : 'записей'}`
}

function formatDay(day: number, month: number, year: number) {
  return new Date(year, month - 1, day).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
}

function escapeCsv(value: string | number) {
  const text = String(value)
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function downloadFinanceReport(report: FinanceReport, month: number, year: number) {
  const rows: Array<Array<string | number>> = [
    ['Финансовый отчёт', `${monthNames[month - 1]} ${year}`],
    [],
    ['Показатели', 'Значение'],
    ['Выручка за месяц', report.revenue],
    ['Расходы за месяц', report.totalExpenses],
    ['Чистая прибыль / убыток', report.netProfit],
    ['Учтённые записи', report.bookingCount],
    ['Средний чек', report.averageCheck],
    ['Пиковый день', report.peakDay ? `${formatDay(report.peakDay.day, month, year)}; ${report.peakDay.revenue} ₽; ${formatBookingCount(report.peakDay.bookings)}` : 'Нет данных'],
    [],
    ['Выручка по дням'],
    ['День', 'Дата', 'Выручка, ₽', 'Записей'],
    ...report.daily.map((item) => [item.day, formatDay(item.day, month, year), item.revenue, item.bookings]),
    [],
    ['Услуги'],
    ['Услуга', 'Записей', 'Выручка, ₽', 'Доля выручки, %'],
    ...report.services.map((item) => [item.title, item.bookings, item.revenue, item.sharePercent]),
    [],
    ['Загрузка по дням недели'],
    ['День недели', 'Записей'],
    ...report.byWeekday.map((item) => [weekdayNames[item.weekday], item.bookings]),
    [],
    ['Загрузка по часам'],
    ['Час', 'Записей'],
    ...report.byHour.map((item) => [`${String(item.hour).padStart(2, '0')}:00`, item.bookings]),
  ]

  const csv = `\uFEFF${rows.map((row) => row.map(escapeCsv).join(';')).join('\r\n')}`
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `finansy-${year}-${String(month).padStart(2, '0')}.csv`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

function RevenueChart({ daily, dailyExpenses, month, year }: { daily: FinanceReport['daily']; dailyExpenses: FinanceReport['dailyExpenses']; month: number; year: number }) {
  const width = 720
  const chartTop = 18
  const chartBottom = 178
  const maxRevenue = Math.max(...daily.map((item) => item.revenue), ...dailyExpenses.map((item) => item.expenses), 1)
  const points = daily.map((item, index) => {
    const x = 30 + index * (660 / Math.max(daily.length - 1, 1))
    const y = chartBottom - item.revenue / maxRevenue * (chartBottom - chartTop)
    const expense = dailyExpenses[index]?.expenses ?? 0
    return { ...item, expense, x, y, expenseY: chartBottom - expense / maxRevenue * (chartBottom - chartTop) }
  })
  const line = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ')
  const area = `${line} L ${points[points.length - 1].x} ${chartBottom} L ${points[0].x} ${chartBottom} Z`
  const expenseLine = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.expenseY}`).join(' ')

  return (
    <svg className="finance-revenue-chart" viewBox={`0 0 ${width} 224`} role="img" aria-label="Выручка и расходы по дням месяца">
      {[0, 1, 2, 3].map((row) => {
        const y = chartTop + row * ((chartBottom - chartTop) / 3)
        return <line key={row} x1="30" x2="690" y1={y} y2={y} className="finance-chart-gridline" />
      })}
      <path d={area} className="finance-chart-area" />
      <path d={line} className="finance-chart-line" />
      <path d={expenseLine} className="finance-chart-expense-line" />
      {points.map((point) => point.bookings > 0 && <circle key={point.day} cx={point.x} cy={point.y} r="3" className="finance-chart-point"><title>{`${formatDay(point.day, month, year)}: ${formatCurrency(point.revenue)}, записей: ${point.bookings}`}</title></circle>)}
      {points.filter((point) => point.day === 1 || point.day % 5 === 0 || point.day === daily.length).map((point) => (
        <text key={point.day} x={point.x} y="207" textAnchor="middle" className="finance-chart-label">{point.day}</text>
      ))}
    </svg>
  )
}

export default function FinanceSection({ loadReport, loadExpenses, createExpense, deleteExpense }: Props) {
  const initialPeriod = getMoscowPeriod()
  const [month, setMonth] = useState(initialPeriod.month)
  const [year, setYear] = useState(initialPeriod.year)
  const [report, setReport] = useState<FinanceReport | null>(null)
  const [expenses, setExpenses] = useState<FinanceExpense[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [expenseModalOpen, setExpenseModalOpen] = useState(false)
  const [expenseSaving, setExpenseSaving] = useState(false)
  const [expenseError, setExpenseError] = useState('')
  const [expenseForm, setExpenseForm] = useState({
    amount: '',
    category: 'Расходники',
    date: `${initialPeriod.year}-${String(initialPeriod.month).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`,
    description: '',
  })

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    setReport(null)
    Promise.all([loadReport(month, year), loadExpenses(month, year)])
      .then(([result, expenseRows]) => { if (active) { setReport(result); setExpenses(expenseRows) } })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Не удалось загрузить финансовый отчёт') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [loadReport, loadExpenses, month, year, attempt])

  const years = Array.from({ length: 7 }, (_, index) => initialPeriod.year - index)
  const maxServiceRevenue = Math.max(...(report?.services.map((service) => service.revenue) ?? []), 1)
  const maxWeekdayBookings = Math.max(...(report?.byWeekday.map((item) => item.bookings) ?? []), 1)
  const maxHourBookings = Math.max(...(report?.byHour.map((item) => item.bookings) ?? []), 1)
  const categoryColors = ['#4f8a73', '#d99b5f', '#7189b7', '#b87979', '#8e7da7']
  const categoryTotal = report?.expensesByCategory.reduce((sum, item) => sum + item.amount, 0) ?? 0
  let categoryStop = 0
  const categoryGradient = report?.expensesByCategory.length
    ? `conic-gradient(${report.expensesByCategory.map((item, index) => {
        const start = categoryStop
        categoryStop += categoryTotal ? item.amount / categoryTotal * 100 : 0
        return `${categoryColors[index % categoryColors.length]} ${start}% ${categoryStop}%`
      }).join(', ')})`
    : 'conic-gradient(#e4e7e2 0 100%)'

  function openExpenseModal() {
    setExpenseError('')
    setExpenseForm({
      amount: '',
      category: 'Расходники',
      date: `${year}-${String(month).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`,
      description: '',
    })
    setExpenseModalOpen(true)
  }

  async function submitExpense(event: FormEvent) {
    event.preventDefault()
    const amount = Number(expenseForm.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      setExpenseError('Укажите сумму расхода больше нуля')
      return
    }
    setExpenseSaving(true)
    setExpenseError('')
    try {
      await createExpense({ amount, category: expenseForm.category, date: expenseForm.date, description: expenseForm.description })
      setExpenseModalOpen(false)
      setAttempt((value) => value + 1)
    } catch (cause) {
      setExpenseError(cause instanceof Error ? cause.message : 'Не удалось добавить расход')
    } finally {
      setExpenseSaving(false)
    }
  }

  async function removeExpense(id: string) {
    try {
      await deleteExpense(id)
      setAttempt((value) => value + 1)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось удалить расход')
    }
  }

  return (
    <section className="finance-page" aria-label="Финансовая аналитика">
      <div className="finance-toolbar">
        <div><h2>Показатели месяца</h2><p>Подтверждённые и завершённые записи · часовой пояс Europe/Moscow</p></div>
        <div className="finance-period">
          <label><span className="sr-only">Месяц отчёта</span><select value={month} onChange={(event) => setMonth(Number(event.target.value))}>{monthNames.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}</select></label>
          <label><span className="sr-only">Год отчёта</span><select value={year} onChange={(event) => setYear(Number(event.target.value))}>{!years.includes(year) && <option value={year}>{year}</option>}{years.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <button type="button" className="icon-button" onClick={() => setAttempt((value) => value + 1)} disabled={loading} aria-label="Обновить финансовый отчёт" title="Обновить"><RefreshCw size={16} /></button>
          <button type="button" className="finance-add-expense-button" onClick={openExpenseModal}><Plus size={16} /><span>Добавить расход</span></button>
          <button type="button" className="finance-export-button" onClick={() => report && downloadFinanceReport(report, month, year)} disabled={loading || !report || !!error}><Download size={16} /><span>Выгрузить в Excel</span></button>
        </div>
      </div>

      {error && <div className="finance-error" role="alert"><span>{error}</span><button type="button" className="secondary-button" onClick={() => setAttempt((value) => value + 1)}>Повторить</button></div>}

      <div className="finance-kpis" aria-label="Ключевые показатели">
        {loading ? Array.from({ length: 6 }, (_, index) => <div className="finance-kpi finance-skeleton" key={index}><span /><strong /><small /></div>) : report && <>
          <article className="finance-kpi"><span className="finance-kpi-icon"><Wallet size={17} /></span><small>Выручка за месяц</small><strong>{formatCurrency(report.revenue)}</strong><span className="finance-kpi-foot">{monthNames[month - 1]} {year}</span></article>
          <article className="finance-kpi"><span className="finance-kpi-icon finance-kpi-icon-expense"><ReceiptText size={17} /></span><small>Расходы за месяц</small><strong>{formatCurrency(report.totalExpenses)}</strong><span className="finance-kpi-foot">{expenses.length} {expenses.length === 1 ? 'трата' : expenses.length < 5 ? 'траты' : 'трат'}</span></article>
          <article className={`finance-kpi ${report.netProfit < 0 ? 'finance-kpi-negative' : 'finance-kpi-positive'}`}><span className="finance-kpi-icon"><TrendingUp size={17} /></span><small>{report.netProfit < 0 ? 'Убыток за месяц' : 'Чистая прибыль'}</small><strong>{formatCurrency(report.netProfit)}</strong><span className="finance-kpi-foot">Выручка минус расходы</span></article>
          <article className="finance-kpi"><span className="finance-kpi-icon"><ReceiptText size={17} /></span><small>Учтённые записи</small><strong>{report.bookingCount}</strong><span className="finance-kpi-foot">Подтверждённые и выполненные</span></article>
          <article className="finance-kpi"><span className="finance-kpi-icon"><TrendingUp size={17} /></span><small>Средний чек</small><strong>{formatCurrency(report.averageCheck)}</strong><span className="finance-kpi-foot">Выручка ÷ учтённые записи</span></article>
          <article className="finance-kpi"><span className="finance-kpi-icon"><CalendarDays size={17} /></span><small>Пиковый день</small><strong>{report.peakDay ? formatDay(report.peakDay.day, month, year) : '—'}</strong><span className="finance-kpi-foot">{report.peakDay ? `${formatCurrency(report.peakDay.revenue)} · ${formatBookingCount(report.peakDay.bookings)}` : 'Нет завершённых записей'}</span></article>
        </>}
      </div>

      {loading && <div className="finance-loading" aria-label="Загружаем отчёт"><LoaderCircle className="spin" size={23} /><span>Загружаем финансовые данные</span></div>}
      {!loading && report && report.bookingCount === 0 && report.totalExpenses === 0 && !error && <div className="finance-empty"><BarChart3 size={28} /><strong>За этот месяц пока нет финансовых операций</strong><span>Добавьте расход или дождитесь подтверждённых визитов, чтобы увидеть расчёт прибыли.</span></div>}

      {!loading && report && (report.bookingCount > 0 || report.totalExpenses > 0) && <>
        <section className="finance-chart-panel">
          <header><div><h3>Динамика выручки и расходов</h3><p>По дням выбранного месяца</p></div><div className="finance-chart-legend"><span><i className="finance-legend-revenue" />Выручка</span><span><i className="finance-legend-expense" />Расходы</span></div></header>
          <RevenueChart daily={report.daily} dailyExpenses={report.dailyExpenses} month={month} year={year} />
        </section>

        <div className="finance-detail-grid">
          <section className="finance-chart-panel finance-services-panel">
            <header><div><h3>Услуги</h3><p>Доля в выборе · доли выручки распределены по цене услуг</p></div></header>
            {report.services.length ? <div className="finance-service-list">{report.services.map((service) => (
              <article className="finance-service-row" key={service.title}>
                <div className="finance-service-info"><strong>{service.title}</strong><span>{formatBookingCount(service.bookings)} · {currencyFormat.format(service.sharePercent)}%</span></div>
                <div className="finance-service-track"><span style={{ width: `${Math.min(100, service.revenue / maxServiceRevenue * 100)}%` }} /></div>
                <strong className="finance-service-revenue">{formatCurrency(service.revenue)}</strong>
              </article>
            ))}</div> : <p className="finance-muted">Названия услуг в записях не указаны.</p>}
          </section>

          <section className="finance-chart-panel finance-peak-panel">
            <header><div><h3>Загрузка по дням</h3><p>Количество завершённых визитов</p></div></header>
            <div className="finance-weekday-list">{report.byWeekday.map((item) => (
              <div className="finance-weekday-row" key={item.weekday}><span>{weekdayNames[item.weekday]}</span><div className="finance-service-track"><span style={{ width: `${item.bookings / maxWeekdayBookings * 100}%` }} /></div><strong>{item.bookings}</strong></div>
            ))}</div>
            <div className="finance-hour-summary"><strong>Популярные часы</strong><span>{report.byHour.some((item) => item.bookings) ? report.byHour.filter((item) => item.bookings).sort((a, b) => b.bookings - a.bookings || a.hour - b.hour).slice(0, 3).map((item) => `${String(item.hour).padStart(2, '0')}:00`).join(' · ') : 'Нет данных'}</span></div>
            <div className="finance-hour-bars" aria-label="Распределение записей по часам">
              {report.byHour.map((item) => <div className="finance-hour-bar" key={item.hour} title={`${String(item.hour).padStart(2, '0')}:00 — ${item.bookings} записей`}><span style={{ height: `${item.bookings / maxHourBookings * 100}%` }} />{item.hour % 6 === 0 && <small>{String(item.hour).padStart(2, '0')}</small>}</div>)}
            </div>
          </section>
        </div>

        <div className="finance-expense-grid">
          <section className="finance-chart-panel finance-category-panel">
            <header><div><h3>Структура расходов</h3><p>По категориям за выбранный месяц</p></div></header>
            {report.expensesByCategory.length ? <div className="finance-category-content">
              <div className="finance-donut" style={{ background: categoryGradient }}><div><strong>{formatCurrency(categoryTotal)}</strong><span>Всего</span></div></div>
              <div className="finance-category-list">
                {report.expensesByCategory.map((item, index) => (
                  <div className="finance-category-row" key={item.category}>
                    <i style={{ background: categoryColors[index % categoryColors.length] }} />
                    <span>{item.category}</span>
                    <strong>{formatCurrency(item.amount)}</strong>
                    <small>{categoryTotal ? currencyFormat.format(item.amount / categoryTotal * 100) : 0}%</small>
                  </div>
                ))}
              </div>
            </div> : <p className="finance-muted">Расходы ещё не добавлены.</p>}
          </section>

          <section className="finance-chart-panel finance-expense-list-panel">
            <header><div><h3>Расходы месяца</h3><p>{expenses.length ? formatBookingCount(expenses.length) : 'Список пуст'}</p></div></header>
            {expenses.length ? <div className="finance-expense-table-wrap"><table className="finance-expense-table">
              <thead><tr><th>Дата</th><th>Категория</th><th>Комментарий</th><th>Сумма</th><th><span className="sr-only">Удалить</span></th></tr></thead>
              <tbody>{expenses.map((expense) => (
                <tr key={expense.id}>
                  <td className="finance-expense-date">{new Date(expense.date).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })}</td>
                  <td><span className="finance-category-badge">{expense.category}</span></td>
                  <td className="finance-expense-comment">{expense.description || '—'}</td>
                  <td className="finance-expense-amount"><strong>{formatCurrency(expense.amount)}</strong></td>
                  <td><button type="button" className="finance-expense-delete" onClick={() => removeExpense(expense.id)} aria-label={`Удалить расход ${expense.category} на ${formatCurrency(expense.amount)}`} title="Удалить расход"><Trash2 size={15} /></button></td>
                </tr>
              ))}</tbody>
            </table></div> : <p className="finance-muted">Добавьте первый расход за выбранный месяц.</p>}
          </section>
        </div>
      </>}

      {expenseModalOpen && <div className="finance-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setExpenseModalOpen(false) }}>
        <div className="finance-expense-modal" role="dialog" aria-modal="true" aria-labelledby="expense-modal-title">
          <header><div><span className="finance-modal-kicker">ФИНАНСЫ</span><h3 id="expense-modal-title">Новый расход</h3></div><button type="button" className="icon-button" onClick={() => setExpenseModalOpen(false)} aria-label="Закрыть"><X size={18} /></button></header>
          <form onSubmit={submitExpense}>
            <label><span>Сумма (₽)</span><input type="number" min="0.01" step="0.01" value={expenseForm.amount} onChange={(event) => setExpenseForm((current) => ({ ...current, amount: event.target.value }))} placeholder="0" required /></label>
            <label><span>Категория</span><select value={expenseForm.category} onChange={(event) => setExpenseForm((current) => ({ ...current, category: event.target.value }))}><option>Расходники</option><option>Аренда</option><option>Зарплата</option><option>Реклама</option><option>Прочее</option></select></label>
            <label><span>Дата</span><input type="date" value={expenseForm.date} onChange={(event) => setExpenseForm((current) => ({ ...current, date: event.target.value }))} required /></label>
            <label className="finance-modal-description"><span>Комментарий</span><textarea value={expenseForm.description} onChange={(event) => setExpenseForm((current) => ({ ...current, description: event.target.value }))} placeholder="Например: гель-лаки и базы" rows={3} /></label>
            {expenseError && <div className="finance-modal-error" role="alert">{expenseError}</div>}
            <div className="finance-modal-actions"><button type="button" className="secondary-button" onClick={() => setExpenseModalOpen(false)} disabled={expenseSaving}>Отмена</button><button type="submit" className="primary-button" disabled={expenseSaving}>{expenseSaving ? 'Сохранение...' : 'Добавить расход'}</button></div>
          </form>
        </div>
      </div>}
    </section>
  )
}
