const DB_NAME = "opencode-canvas"
const STORE = "documents"
const LAST_KEY = "opencode.canvas.lastDocument"

export type CanvasDocumentRecord = { id: string; name: string; bytes: Uint8Array; updatedAt: number }
export type CanvasDocumentSummary = { id: string; name: string; size: number; updatedAt: number }

let db: Promise<IDBDatabase> | undefined

function database() {
  if (!db) {
    db = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 2)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE))
          request.result.createObjectStore(STORE, { keyPath: "id" })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }).catch((error: unknown) => {
      db = undefined
      throw error
    })
  }
  return db
}

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function transactionDone(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export async function listDocuments(): Promise<CanvasDocumentSummary[]> {
  const handle = await database()
  const tx = handle.transaction(STORE, "readonly")
  const records = await requestResult(tx.objectStore(STORE).getAll() as IDBRequest<CanvasDocumentRecord[]>)
  return records
    .map((record) => ({ id: record.id, name: record.name, size: record.bytes.byteLength, updatedAt: record.updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function readDocument(id: string) {
  const handle = await database()
  const tx = handle.transaction(STORE, "readonly")
  const record = await requestResult(tx.objectStore(STORE).get(id) as IDBRequest<CanvasDocumentRecord | undefined>)
  return record
}

export async function writeDocument(record: CanvasDocumentRecord) {
  const handle = await database()
  const tx = handle.transaction(STORE, "readwrite")
  tx.objectStore(STORE).put(record)
  await transactionDone(tx)
}

export async function deleteDocument(id: string) {
  const handle = await database()
  const tx = handle.transaction(STORE, "readwrite")
  tx.objectStore(STORE).delete(id)
  await transactionDone(tx)
}

export function lastDocumentId() {
  return localStorage.getItem(LAST_KEY) ?? undefined
}

export function rememberDocument(id: string | undefined) {
  if (id) localStorage.setItem(LAST_KEY, id)
  else localStorage.removeItem(LAST_KEY)
}

export function decodeBase64(data: string) {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export function downloadDocument(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/octet-stream" }))
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = name.endsWith(".figcraft") ? name : `${name}.figcraft`
  anchor.click()
  URL.revokeObjectURL(url)
}

export function pickDocumentFile() {
  return new Promise<File | undefined>((resolve) => {
    const input = document.createElement("input")
    input.type = "file"
    input.accept = ".figcraft"
    input.onchange = () => resolve(input.files?.[0])
    input.oncancel = () => resolve(undefined)
    input.click()
  })
}
