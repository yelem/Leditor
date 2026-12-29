/**
 * electron-builder `afterPack` hook: closes the ways of Electron to run other
 * code in the name of the app, then signs the macOS bundle.
 *
 * Not `electronFuses` in electron-builder.yml: those are set after this hook,
 * which would break the signature the macOS build gets here.
 */

import { FuseV1Options, FuseVersion } from '@electron/fuses'
import signMac from './adhoc-sign-mac.mjs'

export default async function afterPack(context) {
  // The two halves of a universal macOS build: only the merged app is finished.
  if (/-(x64|arm64)-temp$/.test(context.appOutDir)) return
  const integrity = context.electronPlatformName !== 'linux'
  await context.packager.addElectronFuses(context, {
    version: FuseVersion.V1,
    // ELECTRON_RUN_AS_NODE and NODE_OPTIONS would run any script.
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    // Only the packed code, and only as it was packed (Linux has no such check).
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: integrity
    // EnableNodeCliInspectArguments stays on: the tests of the finished builds
    // (tests/mac, tests/linux) drive the app through it.
  })
  await signMac(context)
}
