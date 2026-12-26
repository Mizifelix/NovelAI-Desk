const database = new Promise((resolve, reject) => {
  const open = indexedDB.open('NovelAI-Shang', 1)
  open.onupgradeneeded = () => {
    open.result.createObjectStore('images', { keyPath: 'id', autoIncrement: true })
  }
  open.onerror = () => reject(open.error)
  open.onsuccess = () => resolve(open.result)
})

async function run(mode, action) {
  const db = await database
  return new Promise((resolve, reject) => {
    const tx = db.transaction('images', mode)
    const req = action(tx.objectStore('images'))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(tx.error)
  })
}

export async function addImage(blob, title, params) {
  const bitmap = await createImageBitmap(blob)
  const { width, height } = bitmap
  const scale = Math.min(1, 420 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const thumb = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.82))
  const record = { blob, thumb, title, params, width, height, folder: '', favorite: false, created: Date.now() }
  record.id = await run('readwrite', store => store.add(record))
  return record
}

export const saveImage = record => run('readwrite', store => store.put(record))
export const deleteImage = id => run('readwrite', store => store.delete(id))
export const listImages = async () => (await run('readonly', store => store.getAll())).reverse()
