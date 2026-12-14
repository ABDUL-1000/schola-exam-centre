import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Everything the centre keeps (its Schola key, questions with answers, PINs, students'
 * answers) is in one file, encrypted with a key made from the exam PIN. Without the PIN
 * the file is unreadable, so a stolen or snooped computer can't show the questions.
 * Writes go to a temp file first, so a power cut never leaves a half-written file.
 */

interface Envelope {
  v: 1
  salt: string
  iv: string
  tag: string
  data: string
}

export class WrongPin extends Error {
  constructor() {
    super('Wrong exam PIN')
  }
}

const deriveKey = (pin: string, salt: Buffer) => scryptSync(pin, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })

export class Vault<T> {
  private key: Buffer | null = null
  private salt: Buffer | null = null
  private pending: NodeJS.Timeout | null = null
  data: T | null = null

  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true })
  }

  private get file() {
    return join(this.dir, 'centre.vault')
  }

  exists() {
    return existsSync(this.file)
  }

  get unlocked() {
    return this.data !== null
  }

  /** First time: make the vault with this PIN. */
  create(pin: string, data: T) {
    this.salt = randomBytes(16)
    this.key = deriveKey(pin, this.salt)
    this.data = data
    this.saveNow()
  }

  unlock(pin: string) {
    const env = JSON.parse(readFileSync(this.file, 'utf8')) as Envelope
    const salt = Buffer.from(env.salt, 'base64')
    const key = deriveKey(pin, salt)
    try {
      const d = createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64'))
      d.setAuthTag(Buffer.from(env.tag, 'base64'))
      const plain = Buffer.concat([d.update(Buffer.from(env.data, 'base64')), d.final()]).toString('utf8')
      this.data = JSON.parse(plain) as T
      this.key = key
      this.salt = salt
    } catch {
      throw new WrongPin()
    }
  }

  lock() {
    this.flush()
    this.data = null
    this.key = null
  }

  /** Save soon (answers arrive every few seconds; this keeps disk writes calm). */
  save() {
    if (this.pending) return
    this.pending = setTimeout(() => {
      this.pending = null
      this.saveNow()
    }, 400)
  }

  flush() {
    if (this.pending) {
      clearTimeout(this.pending)
      this.pending = null
      this.saveNow()
    }
  }

  private get mediaDir() {
    return join(this.dir, 'media')
  }

  /** A picture for offline use, encrypted with the same key as the vault. */
  putBlob(name: string, data: Buffer) {
    if (!this.key) throw new Error('Vault is locked')
    mkdirSync(this.mediaDir, { recursive: true })
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', this.key, iv)
    const enc = Buffer.concat([c.update(data), c.final()])
    const file = join(this.mediaDir, name)
    writeFileSync(`${file}.tmp`, Buffer.concat([iv, c.getAuthTag(), enc]))
    renameSync(`${file}.tmp`, file)
  }

  hasBlob(name: string) {
    return existsSync(join(this.mediaDir, name))
  }

  getBlob(name: string): Buffer | null {
    if (!this.key || !/^[a-f0-9]{32}$/.test(name)) return null
    const file = join(this.mediaDir, name)
    if (!existsSync(file)) return null
    const raw = readFileSync(file)
    try {
      const d = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12))
      d.setAuthTag(raw.subarray(12, 28))
      return Buffer.concat([d.update(raw.subarray(28)), d.final()])
    } catch {
      return null
    }
  }

  saveNow() {
    if (!this.data || !this.key || !this.salt) return
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', this.key, iv)
    const enc = Buffer.concat([c.update(JSON.stringify(this.data), 'utf8'), c.final()])
    const env: Envelope = { v: 1, salt: this.salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: enc.toString('base64') }
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(env))
    renameSync(tmp, this.file)
  }
}
