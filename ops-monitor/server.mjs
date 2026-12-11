import http from 'node:http'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { timingSafeEqual } from 'node:crypto'

const run = promisify(execFile)
const port = Number(process.env.PORT || 8080)
const user = process.env.OPS_USER || ''
const password = process.env.OPS_PASSWORD || ''
if (password.length < 16) throw new Error('OPS_PASSWORD must be at least 16 characters')
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const authFailures = new Map()
async function docker(args) { const { stdout } = await run('docker', args, { timeout: 5000, maxBuffer: 1024 * 1024 }); return stdout }
async function snapshot() {
  const [containers, disk, uptime] = await Promise.all([
    docker(['ps', '-a', '--format', '{{.ID}}|{{.Names}}|{{.Status}}|{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.service"}}']).catch(() => ''),
    run('df', ['-Pk', '/host'], { timeout: 3000 }).then(({ stdout }) => stdout.trim().split('\n').at(-1)?.trim().split(/\s+/)).catch(() => []),
    run('cat', ['/proc/uptime'], { timeout: 1000 }).then(({ stdout }) => Number(stdout.split(' ')[0])).catch(() => os.uptime()),
  ])
  const rows = containers.trim().split('\n').filter(Boolean).map((line) => { const [id, name, status, project, service] = line.split('|'); return { id, name, status, project: project || 'standalone', service: service || '' } })
  const domains = await Promise.all([...new Set(rows.map((r) => r.project))].map(async (project) => {
    try {
      const envText = await docker(['inspect', '-f', '{{range .Config.Env}}{{println .}}{{end}}', rows.find((r) => r.project === project && r.service === 'backend')?.id || ''])
      const domain = envText.split('\n').find((v) => v.startsWith('SITE_DOMAIN='))?.slice(12)
      if (!domain) return [project, null]
      const start = Date.now(); const response = await fetch(`https://${domain}/api/health`, { signal: AbortSignal.timeout(4000) }).catch(() => null)
      return [project, { domain, latency: response ? Date.now() - start : null, healthy: Boolean(response?.ok) }]
    } catch { return [project, null] }
  }))
  const totalMemory = os.totalmem(), freeMemory = os.freemem()
  return { host: { cpu: os.loadavg(), memoryTotal: totalMemory, memoryFree: freeMemory, uptime, diskTotal: Number(disk?.[1]) * 1024 || 0, diskUsed: Number(disk?.[2]) * 1024 || 0 }, containers: rows, domains: Object.fromEntries(domains) }
}
const server = http.createServer(async (req, res) => {
  const expected = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
  const supplied = Buffer.from(req.headers.authorization || '')
  const expectedBuffer = Buffer.from(expected)
  const authorized = supplied.length === expectedBuffer.length && timingSafeEqual(supplied, expectedBuffer)
  const clientIp = req.socket.remoteAddress || 'unknown'
  const failure = authFailures.get(clientIp)
  if (failure?.until > Date.now()) {
    res.writeHead(429, { 'Retry-After': String(Math.ceil((failure.until - Date.now()) / 1000)), 'Cache-Control': 'no-store' })
    return res.end('Too many authentication attempts')
  }
  if (!authorized) {
    const nextCount = (failure?.count || 0) + 1
    authFailures.set(clientIp, nextCount >= 5
      ? { count: nextCount, until: Date.now() + 15 * 60_000 }
      : { count: nextCount, until: 0 })
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Operations"', 'Cache-Control': 'no-store' })
    return res.end('Authentication required')
  }
  authFailures.delete(clientIp)
  res.setHeader('Cache-Control', 'no-store')
  try {
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname === '/api/status') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(await snapshot())) }
    if (url.pathname === '/api/logs') {
      const id = url.searchParams.get('id') || ''
      if (!/^[a-f0-9]{12,64}$/.test(id)) { res.writeHead(400); return res.end('Invalid container') }
      const info = await docker(['inspect', '-f', '{{.Id}}', id])
      if (!info.trim().startsWith(id)) { res.writeHead(400); return res.end('Invalid container') }
      const logs = await docker(['logs', '--tail=200', '--timestamps', id]).catch((error) => `${error.stdout || ''}${error.stderr || ''}`)
      res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ logs }))
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Мониторинг инстансов</title><style>body{font:15px system-ui;background:#f5f3f0;color:#282520;margin:0;padding:32px}main{max-width:1100px;margin:auto}h1{font-weight:550}article{background:white;border:1px solid #e7e3de;border-radius:12px;padding:20px;margin:12px 0}.muted{color:#777}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}pre{white-space:pre-wrap;max-height:380px;overflow:auto;background:#191919;color:#eee;padding:16px;border-radius:8px}button{padding:7px 12px}small{color:#776}</style><main><h1>Мониторинг сервера</h1><p id="updated" class="muted">Загрузка метрик…</p><section id="host" class="grid"></section><h2>Инстансы</h2><section id="services"></section><h2>Логи</h2><pre id="logs">Выберите контейнер</pre></main><script>const e=${esc.toString()};const f=n=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1}).format(n);async function load(){const d=await(await fetch('./api/status')).json();document.querySelector('#updated').textContent='Обновлено '+new Date().toLocaleTimeString('ru-RU');document.querySelector('#host').innerHTML='<article><small>CPU · средняя нагрузка</small><h2>'+d.host.cpu.map(f).join(' / ')+'</h2></article><article><small>Память</small><h2>'+f((d.host.memoryTotal-d.host.memoryFree)/1073741824)+' / '+f(d.host.memoryTotal/1073741824)+' ГБ</h2></article><article><small>Диск</small><h2>'+f(d.host.diskUsed/1073741824)+' / '+f(d.host.diskTotal/1073741824)+' ГБ</h2></article><article><small>Аптайм</small><h2>'+f(d.host.uptime/86400)+' дней</h2></article>';const projects={};for(const c of d.containers)(projects[c.project]??=[]).push(c);document.querySelector('#services').innerHTML=Object.entries(projects).map(([p,cs])=>'<article><h3>'+e(p)+'</h3>'+cs.map(c=>'<p><b>'+e(c.service)+'</b> · '+e(c.status)+' <button onclick="logs(\''+e(c.id)+'\')">Логи</button></p>').join('')+'<p class="muted">'+e((d.domains[p]&&d.domains[p].domain)||'Домен не найден')+' · '+((d.domains[p]&&d.domains[p].latency!==null)?e(d.domains[p].latency)+' мс':'нет ответа')+'</p></article>').join('')||'<p>Контейнеров нет</p>'}async function logs(id){const d=await(await fetch('./api/logs?id='+id)).json();document.querySelector('#logs').textContent=d.logs}load();setInterval(load,15000)</script></html>`)
  } catch (error) { res.writeHead(503, { 'Content-Type': 'text/plain' }); res.end(error.message) }
})
server.listen(port, '0.0.0.0', () => console.log(`ops-monitor listening on ${port}`))
