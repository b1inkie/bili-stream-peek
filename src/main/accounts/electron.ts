import { safeStorage } from 'electron'
import { join } from 'node:path'
import QRCode from 'qrcode'
import { AccountVault } from './vault'
import { BilibiliAccountProvider } from './provider'
import { AccountService } from './service'

/** 壳适配器是模块唯一的Electron依赖；其他项目注入自己的文件路径/加密器即可。 */
export function createAccountService(userData: string): AccountService {
  const protector = {
    available: () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
    encrypt: (value: string) => safeStorage.encryptString(value),
    decrypt: (value: Buffer) => safeStorage.decryptString(value)
  }
  const vault = new AccountVault(join(userData, 'accounts', 'vault.json'), protector)
  return new AccountService(vault, new BilibiliAccountProvider(), value => QRCode.toDataURL(value, { errorCorrectionLevel: 'M', margin: 3, width: 256, color: { dark: '#111111', light: '#ffffff' } }))
}
