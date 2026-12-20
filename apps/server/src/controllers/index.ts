import { AuthController } from './auth.controller.js';
import { OidcController } from './oidc.controller.js';
import { DeviceController } from './device.controller.js';
import { HealthController } from './health.controller.js';
import { TransferController } from './transfer.controller.js';
import { ExternalLinkController } from './external-link.controller.js';
import { UserController } from './user.controller.js';
import { NoteController } from './note.controller.js';

export const controllers = [
  AuthController,
  OidcController,
  DeviceController,
  HealthController,
  TransferController,
  ExternalLinkController,
  UserController,
  NoteController,
];
