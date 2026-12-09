import { createPublicKey } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

const configuration = z.object({ installation: z.literal('nsis'), publicKey: z.string().max(2000) }).strict()
/** 发布配置作为只读extraResource随NSIS安装；缺配置/错公钥时fail closed，不从网络接收新公钥。 */
export async function readUpdateConfiguration(resourcesPath: string): Promise<{ installed: boolean; publicKey: string }> {
  try {
    const value = configuration.parse(JSON.parse(await readFile(join(resourcesPath, 'update-settings.json'), 'utf8')))
    if (createPublicKey(value.publicKey).asymmetricKeyType !== 'ed25519') throw new Error('unsupported key')
    return { installed: true, publicKey: value.publicKey }
  } catch { return { installed: false, publicKey: '' } }
}
