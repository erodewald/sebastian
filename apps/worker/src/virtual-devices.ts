import type { VirtualDeviceEventsRequest } from '@sebastian/protocol';
import { type InstallStub as Stub, st } from './st-client.js';

const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isDeviceId = (id: string) => DEVICE_ID.test(id);

/**
 * Set a virtual device's attributes from outside SmartThings (ADR-007). The path only accepts
 * virtual devices, so this can't fake the state of a real one. One call however many events.
 */
export async function sendVirtualDeviceEvents(
  stub: Stub,
  deviceId: string,
  req: VirtualDeviceEventsRequest,
) {
  return st<unknown>(stub, {
    method: 'POST',
    path: `/v1/virtualdevices/${deviceId}/events`,
    body: { deviceEvents: req.events },
    category: 'bridge',
  });
}
