/** Locate the packaged mobile tools and verify a USB phone before starting capture. */
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, chmod, copyFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type { z } from 'zod'
import { assistantPackage, douyinInspection } from './android-device.ts'
import type { androidStudyConfig, AndroidStudyConfig } from './android-device.ts'
import { KnowledgeError } from './store.ts'
import type { MobileSetupStatus, PhonePlatform } from './types.ts'

const exec = promisify(execFile)
const installerPath = fileURLToPath(new URL('./mobile/motu-knowledge-capture.apk', import.meta.url))
const readerPath = fileURLToPath(new URL('./mobile/channels-player', import.meta.url))
const maximumInstallerBytes = 512 * 1024
type Settings = z.infer<typeof androidStudyConfig>

/** Discovery either confirms a study configuration or reports the first unmet prerequisite. */
type Check = { status: MobileSetupStatus; device?: AndroidStudyConfig; installTarget?: { adbPath: string; serial: string } }

async function accessible(path: string, mode: number): Promise<boolean> {
  return access(path, mode).then(() => true, () => false)
}

/**
 * Install a private executable copy of the bundled reader for the plugin lifetime.
 * @param ctx - plugin scope that removes the private copy on disposal.
 * @returns The executable path when the macOS resource is present and usable.
 */
export async function prepareBundledReader(ctx: Context): Promise<string | undefined> {
  if (process.platform !== 'darwin' || !await accessible(readerPath, constants.R_OK)) return undefined
  let directory: string | undefined
  try {
    const stage = await mkdtemp(join(tmpdir(), 'dsh-channels-reader-'))
    directory = stage
    const executable = join(stage, 'channels-player')
    // npm archives normalize data files to 0644, including the Mach-O resource.
    await copyFile(readerPath, executable)
    await chmod(executable, 0o700)
    ctx.effect(() => () => rm(stage, { recursive: true, force: true }), 'bundled Channels reader')
    return executable
  } catch (error) {
    if (directory) await rm(directory, { recursive: true, force: true })
    ctx.logger.warn('Could not stage the bundled Channels player reader.', error)
  }
}

/** Owns packaged mobile resources and resolves an authorized USB device without starting capture. */
export class MobileSetup {
  /**
   * @param ctx - host-local speech provider registry.
   * @param settings - optional deployment overrides and configured capture lengths.
   * @param bundledReader - executable copy of the packaged macOS reader.
   */
  constructor(private readonly ctx: Context, private readonly settings: Settings, private readonly bundledReader: string | undefined) {}

  private async reader(): Promise<string | undefined> {
    const configured = this.settings.channelsPlayerPath
    if (configured) return await accessible(configured, constants.X_OK) ? configured : undefined
    return this.bundledReader
  }

  private async adb(): Promise<string> {
    if (this.settings.adbPath) return this.settings.adbPath
    const paths = process.platform === 'darwin'
      ? [join(homedir(), 'Library/Android/sdk/platform-tools/adb'), '/opt/homebrew/bin/adb', '/usr/local/bin/adb'] : []
    for (const path of paths) if (await accessible(path, constants.X_OK)) return path
    return 'adb'
  }

  /**
   * @param platform - requested playback app.
   * @param signal - lifetime of the connection check.
   * @param targetSerial - restrict a post-install check to the same phone.
   * @returns A readiness status, with local transport details only for the capture owner.
   */
  async inspect(platform: PhonePlatform, signal: AbortSignal, targetSerial = this.settings.serial): Promise<Check> {
    const requiredVersion = platform === 'douyin' ? '1.1.0' : '1.0.0'
    const minimumVersionCode = platform === 'douyin' ? 2 : 1
    const installerReady = await accessible(installerPath, constants.R_OK)
    const status = (phase: MobileSetupStatus['phase'], installedVersion?: string): MobileSetupStatus =>
      ({ phase, requiredVersion, installerReady, ...(installedVersion && { installedVersion }) })
    const reader = platform === 'wechat-channels' ? await this.reader() : undefined
    if (platform === 'wechat-channels' && !reader) {
      return { status: status(process.platform === 'darwin' || this.settings.channelsPlayerPath ? 'reader-missing' : 'unsupported-host') }
    }
    const adbPath = await this.adb()
    const options = { encoding: 'utf8' as const, timeout: 5000, maxBuffer: 256 * 1024, signal }
    try {
      const { stdout } = await exec(adbPath, ['devices', '-l'], options)
      const records = stdout.split('\n').map(line => /^\s*([a-zA-Z0-9._-]+)\s+(device|unauthorized|offline)\b(.*)$/.exec(line))
        .filter(row => row !== null).filter(row => targetSerial === undefined || row[1] === targetSerial)
      const devices = records.filter(row => row[2] === 'device' && /\busb:/.test(row[3] ?? ''))
      if (devices.length > 1) return { status: status('multiple-devices') }
      const serial = devices[0]?.[1]
      if (!serial) return { status: status(records.some(row => row[2] === 'unauthorized') ? 'device-unauthorized' : 'device-missing') }
      const install = (phase: 'assistant-missing' | 'assistant-outdated' | 'assistant-incomplete', version?: string): Check =>
        ({ status: status(phase, version), installTarget: { adbPath, serial } })
      const command = ['-s', serial, 'shell', 'cmd', 'package', 'list', 'packages', '--show-versioncode', assistantPackage]
      const { stdout: installed } = await exec(adbPath, command, options)
      const match = /^package:art\.motu\.knowledgecapture\s+versionCode:(\d+)\s*$/m.exec(installed)
      if (!match) return installed.trim() ? { status: status('check-failed') } : install('assistant-missing')
      const versionCode = Number(match[1])
      const { stdout: detail } = await exec(adbPath, ['-s', serial, 'shell', 'dumpsys', 'package', assistantPackage], options)
      const installedVersion = /^\s*versionName=([0-9][a-zA-Z0-9._-]{0,40})\s*$/m.exec(detail)?.[1] ?? String(versionCode)
      if (versionCode < minimumVersionCode) return install('assistant-outdated', installedVersion)
      if (platform === 'douyin') {
        const { stdout: instrumentation } = await exec(adbPath, ['-s', serial, 'shell', 'pm', 'list', 'instrumentation'], options)
        if (!instrumentation.split('\n').some(line => line.trim().split(/\s+/, 1)[0] === `instrumentation:${douyinInspection}`)) {
          return install('assistant-incomplete', installedVersion)
        }
      }
      const provider = this.ctx.get('speechToText')?.snapshot().providers.some(row => row.location === 'host-local'
        && (row.preparation.phase === 'ready' || row.preparation.phase === 'standby'))
      if (!provider) return { status: status('asr-missing', installedVersion) }
      return { status: status('ready', installedVersion), device: { ...this.settings, adbPath, serial, ...(reader && { channelsPlayerPath: reader }) } }
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { status: status('adb-missing') }
      return { status: status('check-failed') }
    }
  }

  /**
   * @param platform - playback app whose companion requirement must be met.
   * @param signal - cancellation of the USB installation request.
   * @returns The status of the same phone after installation or a new connection check.
   */
  async install(platform: PhonePlatform, signal: AbortSignal): Promise<MobileSetupStatus> {
    const { status, installTarget } = await this.inspect(platform, signal)
    if (!installTarget) return status
    const { adbPath, serial } = installTarget
    const file = await stat(installerPath).catch(() => undefined)
    if (!file?.isFile() || file.size === 0 || file.size > maximumInstallerBytes) {
      throw new KnowledgeError('mobile-installer-unavailable', 'The signed Android installer is unavailable in this plugin package.')
    }
    try {
      const result = await exec(adbPath, ['-s', serial, 'install', '--no-incremental', '-r', installerPath],
        { encoding: 'utf8', timeout: 90_000, maxBuffer: 256 * 1024, signal })
      if (!/^Success\s*$/m.test(result.stdout)) throw Error('Android did not confirm installation')
    } catch (error) {
      signal.throwIfAborted()
      const detail = error instanceof Error ? error.message : ''
      if (detail.includes('INSTALL_FAILED_UPDATE_INCOMPATIBLE')) {
        throw new KnowledgeError('mobile-install-signature', 'The installed companion uses a different signing identity.', { cause: error })
      }
      throw new KnowledgeError('mobile-install-unconfirmed', 'Android did not confirm installation. Check the phone, then check the connection again.', { cause: error })
    }
    const checked = await this.inspect(platform, signal, serial)
    if (checked.installTarget) {
      throw new KnowledgeError('mobile-install-unconfirmed', 'The phone still reports that the companion is missing or out of date.')
    }
    return checked.status
  }
}
