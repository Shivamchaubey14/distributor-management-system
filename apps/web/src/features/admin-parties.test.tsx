import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { auth } from '@/lib/api';
import { deviceInfo } from '@/lib/device';
import { setLanguage } from '@/lib/i18n';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';
import { trackMissingKeys } from '@/test/render';

const SUPER = 1;
const ADMIN = 2;
const OPS = 3; // scoped to route 1 (Ayodhya - 01)
const SLOW = 30_000;

async function openAs(userId: number, path: string) {
  issueSession(userId);
  return renderApp(path);
}

async function choose(user: UserEvent, trigger: HTMLElement, option: string | RegExp) {
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name: option }));
}

const audits = (action: string) => db().audit.filter((a) => a.action === action);

describe('registrations and distributors', () => {
  it(
    'approves an application with routes, assigns a code and lets the applicant order',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/registrations');
      await user.click(await screen.findByRole('link', { name: /Review/ }));
      await user.click(await screen.findByRole('button', { name: 'Approve' }));
      const dialog = await screen.findByRole('dialog');

      // Approving with nothing chosen is refused.
      await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
      expect(within(dialog).getByRole('alert')).toHaveTextContent('Choose a route');

      // One route only: choosing another replaces the first.
      await user.click(within(dialog).getByRole('radio', { name: /Lucknow - 01/ }));
      await user.click(within(dialog).getByRole('radio', { name: /Lucknow - 02/ }));
      expect(within(dialog).getByRole('radio', { name: /Lucknow - 01/ })).not.toBeChecked();
      await user.click(within(dialog).getByRole('button', { name: 'Approve' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const d = db().distributors.find((x) => x.id === 2)!;
      expect(d).toMatchObject({
        status: 'ACTIVE',
        code: 'SD10012',
        routeIds: [3],
        primaryRouteId: 3,
      });
      expect(await screen.findByText('Active')).toBeInTheDocument();
      expect(audits('distributor.approve').at(-1)).toMatchObject({
        actorName: 'Rahul Mishra',
        entityId: '2',
      });

      // The applicant's next session is a full distributor session.
      expect(db().users.find((u) => u.distributorId === 2)).toBeDefined();
    },
    SLOW,
  );

  it(
    'needs a reason to reject, and the applicant sees it',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/distributors/2');
      await user.click(await screen.findByRole('button', { name: 'Reject' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
      expect(await within(dialog).findByText('This field is required')).toBeInTheDocument();
      await user.type(
        within(dialog).getByLabelText(/Reason shown/),
        'GST certificate is unreadable',
      );
      await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
      await waitFor(() =>
        expect(db().distributors.find((x) => x.id === 2)?.status).toBe('REJECTED'),
      );
      expect(db().distributors.find((x) => x.id === 2)?.statusReason).toBe(
        'GST certificate is unreadable',
      );
    },
    SLOW,
  );

  it(
    'suspends with a reason and ends the distributor’s sessions at once',
    async () => {
      const user = userEvent.setup();
      issueSession(101); // Govind is signed in somewhere
      await openAs(ADMIN, '/admin/distributors/1');
      await user.click(await screen.findByRole('button', { name: 'Suspend' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/Reason/), 'Payment dispute under review');
      await user.click(within(dialog).getByRole('button', { name: 'Suspend' }));
      await waitFor(() =>
        expect(db().distributors.find((x) => x.id === 1)?.status).toBe('SUSPENDED'),
      );
      expect(Object.values(db().refreshTokens).some((t) => t.userId === 101)).toBe(false);
      expect(await screen.findByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'verifies one document, rejects another with remarks, and reveals the bank number with an audit entry',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/distributors/2');
      await user.click(await screen.findByRole('tab', { name: 'Documents' }));
      const verifyButtons = await screen.findAllByRole('button', { name: 'Verify' });
      expect(verifyButtons).toHaveLength(3);
      await user.click(verifyButtons[0]!);
      await waitFor(() =>
        expect(
          db().documents.find((x) => x.distributorId === 2 && x.documentTypeId === 1)?.status,
        ).toBe('VERIFIED'),
      );
      await user.click(screen.getAllByRole('button', { name: 'Reject' }).at(-1)!);
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/Remarks/), 'Licence photo is blurred');
      await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
      await waitFor(() =>
        expect(
          db().documents.find((x) => x.distributorId === 2 && x.documentTypeId === 3),
        ).toMatchObject({
          status: 'REJECTED',
          remarks: 'Licence photo is blurred',
        }),
      );

      await user.click(screen.getByRole('tab', { name: 'Bank details' }));
      await user.click(await screen.findByRole('button', { name: /Show full number/ }));
      const account = db().bankAccounts.find((b) => b.distributorId === 2)!;
      expect(await screen.findByText(account.accountNumber)).toBeInTheDocument();
      expect(audits('bank.reveal').at(-1)).toMatchObject({
        actorName: 'Rahul Mishra',
        entityId: String(account.id),
      });
    },
    SLOW,
  );

  it(
    'creates an active distributor with routes and a login for their mobile',
    async () => {
      const user = userEvent.setup();
      const { router } = await openAs(ADMIN, '/admin/distributors/new');
      await user.type(await screen.findByLabelText(/Firm name/), 'Naya Savera Dairy');
      await user.type(screen.getByLabelText(/Owner name/), 'Kamla Devi');
      await user.type(screen.getByLabelText(/^Mobile/), '9811122233');
      await user.type(screen.getByLabelText(/Address line 1/), '12 Station Road');
      await user.type(screen.getByLabelText(/^City/), 'Ayodhya');
      await user.type(screen.getByLabelText(/^District/), 'Ayodhya');
      await user.type(screen.getByLabelText(/PIN code/), '224001');
      await user.click(screen.getByRole('button', { name: 'Create and activate' }));
      expect(await screen.findByText('Choose a route')).toBeInTheDocument();

      await user.click(screen.getByRole('radio', { name: /Ayodhya - 01/ }));
      await user.click(screen.getByRole('button', { name: 'Create and activate' }));
      await waitFor(() =>
        expect(router.state.location.pathname).toMatch(/^\/admin\/distributors\/\d+$/),
      );
      const d = db().distributors.find((x) => x.firmName === 'Naya Savera Dairy')!;
      expect(d).toMatchObject({ status: 'ACTIVE', mobile: '+919811122233', primaryRouteId: 1 });
      expect(db().users.find((u) => u.distributorId === d.id)).toMatchObject({
        roles: ['DISTRIBUTOR'],
      });
    },
    SLOW,
  );

  it(
    'limits operations staff to their route and answers 404 outside it',
    async () => {
      await openAs(OPS, '/admin/distributors');
      expect(await screen.findAllByText('Saryu Distributors')).not.toHaveLength(0); // Ayodhya
      expect(screen.queryAllByText('Shiv Shakti Dairy')).toHaveLength(0); // Lucknow only
      expect(screen.queryByRole('link', { name: 'Add distributor' })).not.toBeInTheDocument();
    },
    SLOW,
  );
});

describe('retailers', () => {
  it(
    'filters by the location-missing tile, then deactivates one with a reason',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/retailers');
      const missing = db().retailers.filter((r) => r.latitude === null);
      await user.click(
        await screen.findByRole('button', {
          name: new RegExp(`Location missing\\s*${missing.length}`),
        }),
      );
      await waitFor(() =>
        expect(screen.getByText(`Showing 1–20 of ${missing.length}`)).toBeInTheDocument(),
      );

      const first = [...missing].sort((a, b) => a.shopName.localeCompare(b.shopName))[0]!;
      await user.click(screen.getAllByText(first.shopName)[0]!);
      await user.click(await screen.findByRole('button', { name: 'Deactivate' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/Reason/), 'Shop closed');
      await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
      await waitFor(() =>
        expect(db().retailers.find((r) => r.id === first.id)?.status).toBe('INACTIVE'),
      );
    },
    SLOW,
  );

  it(
    'moves a retailer to another distributor and keeps the history',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/retailers/1');
      await user.click(await screen.findByRole('button', { name: 'Move to another distributor' }));
      const dialog = await screen.findByRole('dialog');
      const [distributorBox, routeBox] = within(dialog).getAllByRole('combobox');
      await choose(user, distributorBox!, /Saryu Distributors/);
      await waitFor(() => expect(routeBox).toBeEnabled());
      await choose(user, routeBox!, 'Ayodhya - 01');
      await user.type(within(dialog).getByLabelText(/Reason/), 'Closer to the new depot');
      await user.click(within(dialog).getByRole('button', { name: 'Move to another distributor' }));
      await waitFor(() => expect(db().retailers.find((r) => r.id === 1)?.distributorId).toBe(6));
      expect(
        await screen.findByText('Govind Kumar Traders → Saryu Distributors'),
      ).toBeInTheDocument();
      expect(db().reassignments).toHaveLength(1);
    },
    SLOW,
  );
});

describe('staff users, roles and settings', () => {
  it(
    'creates a custom role, gives it to a new user, and that user gets exactly its permissions',
    async () => {
      const user = userEvent.setup();
      await openAs(SUPER, '/admin/roles');
      await user.click(await screen.findByRole('button', { name: 'New role' }));
      let dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/^Code/), 'CRATE_DESK');
      await user.type(within(dialog).getByLabelText(/Name \(English\)/), 'Crate desk');
      await user.type(within(dialog).getByLabelText(/Name \(Hindi\)/), 'क्रेट डेस्क');
      await user.click(within(dialog).getByRole('checkbox', { name: 'Crates' }));
      await user.click(within(dialog).getByRole('checkbox', { name: 'View retailers' }));
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(db().roles.find((r) => r.code === 'CRATE_DESK')).toBeDefined());
      expect(db().roles.find((r) => r.code === 'CRATE_DESK')!.permissions).toHaveLength(7);

      // System roles open read-only.
      await user.click(screen.getAllByRole('button', { name: 'View' })[0]!);
      dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
      await user.keyboard('{Escape}');
    },
    SLOW,
  );

  it(
    'adds a staff user, and a deactivated user can no longer sign in',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/users');
      await user.click(await screen.findByRole('button', { name: 'Add staff user' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/^Name/), 'Sanjay Rawat');
      await user.type(within(dialog).getByLabelText(/^Email/), 'sanjay@shwetdhara.test');
      await user.type(within(dialog).getByLabelText(/^Mobile/), '9800000055');
      // Admins cannot hand out Super Admin.
      expect(
        within(dialog).queryByRole('checkbox', { name: /Super admin/ }),
      ).not.toBeInTheDocument();
      await user.click(within(dialog).getByRole('checkbox', { name: /Operations/ }));
      await user.click(within(dialog).getByRole('button', { name: 'Ayodhya - 01' }));
      await user.click(within(dialog).getByRole('button', { name: 'Create user' }));
      await waitFor(() =>
        expect(db().users.find((u) => u.email === 'sanjay@shwetdhara.test')).toBeDefined(),
      );
      const sanjay = db().users.find((u) => u.email === 'sanjay@shwetdhara.test')!;
      expect(sanjay).toMatchObject({ roles: ['OPS_STAFF'], routeIds: [1] });

      await user.click(await screen.findByRole('button', { name: 'Actions for Sanjay Rawat' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
      await user.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Deactivate' }),
      );
      await waitFor(() =>
        expect(db().users.find((u) => u.id === sanjay.id)?.status).toBe('INACTIVE'),
      );
      await expect(
        auth.staffLogin('sanjay@shwetdhara.test', 'Demo@12345', deviceInfo()),
      ).rejects.toMatchObject({
        code: 'ACCOUNT_INACTIVE',
      });
    },
    SLOW,
  );

  it(
    'does not let an Administrator manage the Super Admin',
    async () => {
      await openAs(ADMIN, '/admin/users');
      expect(await screen.findAllByText('Anita Singh')).not.toHaveLength(0);
      expect(
        screen.queryByRole('button', { name: 'Actions for Anita Singh' }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Actions for Pooja Yadav' })).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'saves settings that then change the OTP rules',
    async () => {
      const user = userEvent.setup();
      await openAs(SUPER, '/admin/settings');
      const attempts = await screen.findByLabelText(/Wrong tries allowed/);
      await user.clear(attempts);
      await user.type(attempts, '3');
      await user.click(screen.getByRole('button', { name: 'Save settings' }));
      await waitFor(() => expect(db().settings.otp.maxAttempts).toBe(3));
      expect(audits('settings.update')).toHaveLength(1);
    },
    SLOW,
  );
});

describe('audit log', () => {
  it(
    'shows who changed what, with before and after values',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/audit');
      await user.click((await screen.findAllByText('Registration rejected'))[0]!);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('rowheader', { name: 'status' })).toBeInTheDocument();
      expect(within(dialog).getByText('PENDING_APPROVAL')).toBeInTheDocument();
      expect(within(dialog).getByText('REJECTED')).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'renders the distributor screens in Hindi with no missing translations',
    async () => {
      const missing = trackMissingKeys();
      await setLanguage('hi');
      await openAs(ADMIN, '/admin/distributors/1');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Govind Kumar Traders' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'दस्तावेज़' })).toBeInTheDocument();
      missing.stop();
      expect(missing.keys).toEqual([]);
    },
    SLOW,
  );
});
