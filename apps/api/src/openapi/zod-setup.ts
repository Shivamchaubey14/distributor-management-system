/**
 * Lets the OpenAPI generator read Zod schemas (ADR-12). With Zod 4 this only
 * affects schemas created afterwards, so this module is imported first, before
 * anything that loads @dms/contracts (see app.ts).
 */
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);
