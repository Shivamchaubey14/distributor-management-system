import { describe, expect, it } from 'vitest';
import { assistantToolsFor } from './assistant';
import { SYSTEM_ROLE_PERMISSIONS } from './permissions';

describe('assistant tools by user (DEC-074)', () => {
  it('gives a distributor their own tools, and staff the dairy-wide ones', () => {
    const mine = assistantToolsFor(SYSTEM_ROLE_PERMISSIONS.DISTRIBUTOR, 'DISTRIBUTOR');
    expect(mine).toEqual(
      expect.arrayContaining([
        'my_orders',
        'place_order',
        'change_order',
        'cancel_my_order',
        'pay_now',
        'my_slips',
        'app_guide',
      ]),
    );
    expect(mine).not.toContain('orders_summary');
    expect(mine).not.toContain('dues');
    const admin = assistantToolsFor(SYSTEM_ROLE_PERMISSIONS.ADMIN, 'STAFF');
    expect(admin).toContain('confirm_orders');
    expect(admin).not.toContain('place_order');
  });
});
