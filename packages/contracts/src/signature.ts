import { z } from 'zod';

/** The signature pad's box: path coordinates run 0–600 across and 0–200 down (DEC-072). */
export const SIGNATURE_BOX = { width: 600, height: 200 } as const;

/** A signature as SVG path data: move and line commands with numbers only, so it is safe to draw anywhere. */
export const signatureSchema = z
  .string()
  .trim()
  .min(8)
  .max(40_000)
  .regex(/^M[\d.\s,MLml-]*$/, 'A signature is path data (M and L commands)');
