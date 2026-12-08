import type { FastifyRequest } from 'fastify';
import type { AuditRecorder } from '../../platform/audit.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import type { Door } from '../../platform/identity/index.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import { MongoDeviceRepository } from './repository.mongo.ts';
import { DEVICE_COOKIE, deviceRoutes, PAIRING_COOKIE } from './routes.ts';
import { createDevicesService } from './service.ts';

/** Public API of the `devices` module: pairing, the device port and revoking. */
export function createDevicesModule(deps: {
  bus: EventBus;
  stationIds(ctx: StoreContext): Promise<string[]>;
  audit: AuditRecorder;
}) {
  const service = createDevicesService({ devices: new MongoDeviceRepository(), ...deps });
  const deviceDoor: Door = (request: FastifyRequest) =>
    service.principalFromCredential(request.cookies[DEVICE_COOKIE]);
  return { service, deviceDoor, routes: deviceRoutes };
}

export type DevicesModule = ReturnType<typeof createDevicesModule>;
export type { DevicesService } from './service.ts';
export { DEVICE_COOKIE, PAIRING_COOKIE };
