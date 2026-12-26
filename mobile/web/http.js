const pending = new Map()
let serial = 0

if (typeof window !== 'undefined') {
  window.__shangHttpCallback = (id, json) => {
    const task = pending.get(id)
    if (!task) return // cancellation can race a completed request
    pending.delete(id)
    try {
      const response = JSON.parse(json)
      if (response.error) throw new Error(response.error)
      task.resolve(response)
    } catch (error) {
      task.reject(error)
    }
  }
}

function nativeRequest(payload, signal) {
  const id = String(++serial)
  const cancel = () => {
    pending.get(id)?.reject(signal.reason)
    pending.delete(id)
    window.ShangAndroid.cancelRequest(id)
  }
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    signal?.addEventListener('abort', cancel, {once:true})
    window.ShangAndroid.httpRequest(id, JSON.stringify(payload))
  }).finally(() => {
    signal?.removeEventListener('abort', cancel)
    pending.delete(id)
  })
}

export function asDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export async function base64(blob) {
  return (await asDataUrl(blob)).split(',')[1]
}

export async function request({ signal, ...payload }) {
  signal?.throwIfAborted()
  let response
  if (globalThis.ShangAndroid) {
    response = await nativeRequest(payload, signal)
  } else {
    const { url, method, headers, body, bodyBase64, responseType } = payload
    const res = await fetch(url, {
      method, headers, signal, credentials:'omit', redirect:'error',
      body: bodyBase64 === undefined ? body : Uint8Array.from(atob(bodyBase64), c => c.charCodeAt(0))
    })
    response = {
      status: res.status,
      body: responseType === 'base64' ? await base64(await res.blob()) : await res.text()
    }
  }
  if (response.status < 200 || response.status >= 300) {
    const error = new Error('HTTP ' + response.status)
    error.status = response.status
    throw error
  }
  return response.body
}
