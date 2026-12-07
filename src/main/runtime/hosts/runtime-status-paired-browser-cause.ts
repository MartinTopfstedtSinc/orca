import {
  runtimeBrowserUnavailableCause,
  type RuntimeBrowserUnavailableCause
} from '../browser/installation/runtime-browser-commands-factory'
import { peekBrowserHostLeaseRegistry } from '../browser-host/leases/browser-host-lease-registry-instance'
import { hasActivePairedPageHost } from '../browser-host/leases/browser-host-lease-controllers'
import { peekBrowserHostRequestRegistry } from '../browser-host/leases/browser-host-request-registry'
import { peekDesktopBrowserBridgeRegistry } from '../desktop-browser-bridge/desktop-browser-bridge-registry'

/** An unconfigured browser is not a degradation while a paired desktop host can serve its pages. */
export function effectiveBrowserUnavailableCause(
  canBrowse: boolean,
  hasHeadlessCommands: boolean,
  desktopBrowserBridge: boolean,
  runtime: { getRuntimeId(): string }
): RuntimeBrowserUnavailableCause | null {
  const rawCause = canBrowse || hasHeadlessCommands ? null : runtimeBrowserUnavailableCause()
  if (rawCause?.reason !== 'unconfigured') {
    return rawCause
  }
  const leases = peekBrowserHostLeaseRegistry(runtime)
  const hasPairedDesktopBrowser =
    Boolean(peekBrowserHostRequestRegistry(runtime)?.hasVolunteer()) ||
    (leases !== undefined && hasActivePairedPageHost(leases) === true) ||
    (desktopBrowserBridge && Boolean(peekDesktopBrowserBridgeRegistry(runtime)?.hasAttachment()))
  return hasPairedDesktopBrowser ? null : rawCause
}
