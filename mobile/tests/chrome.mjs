import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, dirname, extname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

function chromePath() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN
  if (process.platform !== 'win32') return 'google-chrome'
  const roots = ['ProgramFiles', 'LOCALAPPDATA', 'ProgramFiles(x86)'].map(key => process.env[key])
  const chrome = roots.filter(Boolean).map(root => join(root, 'Google/Chrome/Application/chrome.exe')).find(existsSync)
  if (!chrome) throw new Error('Set CHROME_BIN to your Chrome executable')
  return chrome
}

function webServer() {
  const root = new URL('../web/', import.meta.url)
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
  const files = new Map()
  for (const file of readdirSync(root, { withFileTypes: true })) {
    const type = mime[extname(file.name)]
    if (type && file.isFile()) files.set('/' + file.name, { type, data: readFileSync(new URL(file.name, root)) })
  }
  return createServer((req, res) => {
    const asset = files.get(req.url.split('?')[0])
    if (req.method !== 'GET' || !asset) return res.writeHead(404).end()
    res.writeHead(200, {
      'content-type': asset.type + '; charset=utf-8', 'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; connect-src blob: data:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; base-uri 'none'; form-action 'none'"
    })
    res.end(asset.data)
  })
}

async function pageSocket(child, profile) {
  let failure
  child.once('error', error => { failure = error })
  const portFile = join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 300; i++) {
    if (failure) throw failure
    if (child.exitCode !== null) throw new Error('Chrome exited ' + child.exitCode)
    if (existsSync(portFile)) {
      const port = Number(readFileSync(portFile, 'utf8').split('\n')[0])
      if (port) {
        const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
        const page = tabs.find(tab => tab.type === 'page')
        if (page) return new WebSocket(page.webSocketDebuggerUrl)
      }
    }
    await sleep(50)
  }
  throw new Error('Chrome startup timed out')
}

async function connect(socket, url) {
  const pending = new Map(), errors = []
  const local = new URL(url).origin
  let id = 0
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP timeout: ' + method)), 15000)
      pending.set(++id, { resolve, reject, timer })
      socket.send(JSON.stringify({ id, method, params }))
    })
  }
  const describe = e => e.exception?.description || e.text
  socket.onclose = () => {
    for (const task of pending.values()) {
      clearTimeout(task.timer)
      task.reject(new Error('Chrome disconnected'))
    }
    pending.clear()
  }
  socket.onmessage = event => {
    const msg = JSON.parse(event.data)
    if (msg.id) {
      const task = pending.get(msg.id)
      clearTimeout(task.timer)
      pending.delete(msg.id)
      if (msg.error) task.reject(new Error(msg.error.message))
      else task.resolve(msg.result)
      return
    }
    const { method, params } = msg
    if (method === 'Runtime.exceptionThrown') errors.push(describe(params.exceptionDetails))
    // CSP can reject an attempted connection before Network.requestWillBeSent.
    if (method === 'Log.entryAdded' && params.entry.level === 'error') {
      errors.push(params.entry.source + ': ' + params.entry.text)
    }
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      errors.push(params.args.map(arg => arg.description || arg.value).join(' '))
    }
    if (method === 'Network.requestWillBeSent' || method === 'Network.webSocketCreated') {
      const address = params.request?.url || params.url
      if (!/^(data:|blob:|about:)/.test(address) && new URL(address).origin !== local) {
        errors.push('External request: ' + new URL(address).origin)
      }
    }
    if (method === 'Fetch.requestPaused') {
      const { requestId, request } = params
      const decision = new URL(request.url).origin === local
        ? send('Fetch.continueRequest', { requestId })
        : send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
      decision.catch(error => errors.push(error.message))
    }
  }
  await once(socket, 'open', { signal: AbortSignal.timeout(10000) })
  await Promise.all(['Runtime', 'Page', 'Network', 'Log'].map(domain => send(domain + '.enable')))
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http://*' }, { urlPattern: 'https://*' }] })
  async function evalJS(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(describe(exceptionDetails))
    return result.value
  }
  return { evalJS, send, errors, url }
}

export async function withChrome(run) {
  const executable = chromePath()
  const server = webServer()
  const build = join(import.meta.dirname, 'build')
  await mkdir(build, { recursive: true })
  const profile = await mkdtemp(join(build, 'chrome-'))
  let child, closed, socket
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + server.address().port + '/index.html'
    child = spawn(executable, [
      '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-sync',
      // Nested Windows sandbox launches cannot create Chrome's renderer and GPU job objects.
      ...(process.platform === 'win32' && process.env.CODEX_SANDBOX_NETWORK_DISABLED
        ? ['--disable-gpu', '--no-sandbox'] : []),
      '--disable-background-networking', '--disable-component-update', '--disable-extensions',
      '--disable-default-apps', '--metrics-recording-only', '--proxy-server=http://127.0.0.1:9',
      '--proxy-bypass-list=127.0.0.1', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'
    ], { windowsHide: true, stdio: 'ignore' })
    closed = new Promise(resolve => child.once('close', resolve))
    socket = await pageSocket(child, profile)
    return await run(await connect(socket, url))
  } finally {
    server.close()
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 0, method: 'Browser.close' }))
    if (child) {
      const stop = setTimeout(() => child.kill(), 3000)
      await closed
      clearTimeout(stop)
    }
    const actual = realpathSync(profile)
    if (dirname(actual) !== build || !basename(actual).startsWith('chrome-')) throw new Error('Unexpected profile path')
    await rm(actual, { recursive: true, maxRetries: 10, retryDelay: 100 })
  }
}
