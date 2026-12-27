/// <reference types="electron-vite/node" />

interface ImportMetaEnv {
  /** See services/mac-update.ts. */
  readonly MAIN_VITE_MAC_FEED?: string
}
