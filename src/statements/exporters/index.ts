import { contabilizeiOfx } from './contabilizei';
import { standardOfx } from './standard';
import type { ExportProfile } from './types';

export const exportProfiles: ExportProfile[] = [standardOfx, contabilizeiOfx];
