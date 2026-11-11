import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { auth } from '@/lib/api';
import { restoreSession } from '@/lib/api';
import { db } from '@/mocks/store';
import { useAuth } from '@/stores/auth';
import { renderApp } from '@/test/app';

async function requestOtp(user: UserEvent, mobile: string) {
  await user.type(await screen.findByLabelText(/Mobile number/), mobile);
  await user.click(screen.getByRole('button', { name: 'Send code' }));
  await screen.findByRole('heading', { name: 'Enter the code' });
}

async function enterOtp(user: UserEvent, code: string) {
  await user.type(screen.getByLabelText('Digit 1 of 6'), code);
}

describe('distributor sign-in', () => {
  it('signs in by OTP, lands on the portal and adopts the saved Hindi preference', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login');
    await requestOtp(user, '9876543210');
    expect(screen.getByText(/\+91 98765 43210/)).toBeInTheDocument();
    await enterOtp(user, '123456');

    await waitFor(() => expect(router.state.location.pathname).toBe('/app'));
    // Govind's saved language is Hindi and nothing was chosen on this device.
    expect(await screen.findAllByRole('link', { name: 'होम' })).not.toHaveLength(0);
    expect(document.documentElement.lang).toBe('hi');
    expect(useAuth.getState().principal?.distributor?.code).toBe('SD10001');
  });

  it('shows attempts left on a wrong code and never reveals whether a number exists', async () => {
    const user = userEvent.setup();
    await renderApp('/login');
    await requestOtp(user, '9876543210');
    await enterOtp(user, '111111');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That code is incorrect. 4 attempts left.',
    );
  });

  it('keeps the language picked on this device instead of the saved preference', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login');
    await user.click(await screen.findByRole('radio', { name: 'English' }));
    await requestOtp(user, '9876543210');
    await enterOtp(user, '123456');
    await waitFor(() => expect(router.state.location.pathname).toBe('/app'));
    expect(document.documentElement.lang).toBe('en');
    await waitFor(() => expect(db().users.find((u) => u.id === 101)?.language).toBe('en'));
  });

  it('sends a pending applicant to the status page and keeps them out of the portal', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login');
    await requestOtp(user, '9123456789');
    await enterOtp(user, '123456');
    await waitFor(() => expect(router.state.location.pathname).toBe('/application'));
    expect(await screen.findByText('Under review')).toBeInTheDocument();
    expect(screen.getByText('Sharma Dairy Agency')).toBeInTheDocument();

    await router.navigate('/app/orders');
    await waitFor(() => expect(router.state.location.pathname).toBe('/application'));
  });

  it('shows the rejection reason to a rejected applicant', async () => {
    const user = userEvent.setup();
    await renderApp('/login');
    await requestOtp(user, '9000000001');
    await enterOtp(user, '123456');
    expect(await screen.findByText('Not approved')).toBeInTheDocument();
    expect(screen.getByText(/FSSAI licence has expired/)).toBeInTheDocument();
  });
});

describe('distributor registration', () => {
  it('registers a new number through all three steps and uploads documents', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/register/start');
    await requestOtp(user, '9988776655');
    await enterOtp(user, '123456');
    await waitFor(() => expect(router.state.location.pathname).toBe('/register'));

    // Step 1: validation stops progress until required fields are valid.
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findAllByText('This field is required')).toHaveLength(2);
    await user.type(screen.getByLabelText(/Firm name/), 'Kanha Dairy Point');
    await user.type(screen.getByLabelText(/Owner name/), 'Kanha Yadav');
    await user.type(screen.getByLabelText(/PAN/), 'abcde1234f');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    // Step 2: address.
    await user.type(await screen.findByLabelText(/Address line 1/), 'Near Ram Path');
    await user.type(screen.getByLabelText(/^City/), 'Ayodhya');
    await user.type(screen.getByLabelText(/District/), 'Ayodhya');
    await user.type(screen.getByLabelText(/PIN code/), '224001');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    // Step 3: mandatory documents and terms.
    await screen.findByText('PAN card');
    await user.click(screen.getByRole('button', { name: 'Submit application' }));
    expect(await screen.findAllByText('This document is required')).toHaveLength(3);

    // Multipart upload over HTTP is covered by the api-client tests; here we
    // check that the form uploads the right files with the right types.
    const upload = vi
      .spyOn(auth, 'uploadRegistrationDocument')
      .mockImplementation(async (file, documentTypeId, expiryDate) => ({
        id: documentTypeId,
        documentTypeId,
        documentTypeName: 'doc',
        documentNumberMasked: null,
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        expiryDate: expiryDate ?? null,
        status: 'PENDING' as const,
        remarks: null,
        uploadedAt: new Date().toISOString(),
      }));

    const pdf = (name: string) => new File(['%PDF-1.4'], name, { type: 'application/pdf' });
    await user.upload(screen.getByLabelText('PAN card'), pdf('pan.pdf'));
    await user.upload(screen.getByLabelText('Cancelled cheque'), pdf('cheque.pdf'));
    await user.upload(screen.getByLabelText('FSSAI licence'), pdf('fssai.pdf'));
    await user.click(screen.getByRole('button', { name: /Valid until/ }));
    const grid = await screen.findByRole('grid');
    for (let i = 0; i < 24 && !grid.querySelector('[data-date="2027-03-31"]'); i += 1) {
      await user.click(screen.getByRole('button', { name: 'Next month' }));
    }
    await user.click(grid.querySelector<HTMLElement>('[data-date="2027-03-31"]')!);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Submit application' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/application'));
    expect(await screen.findByText('Kanha Dairy Point')).toBeInTheDocument();
    expect(upload.mock.calls.map(([file, typeId, expiry]) => [file.name, typeId, expiry])).toEqual([
      ['pan.pdf', 1, null],
      ['cheque.pdf', 2, null],
      ['fssai.pdf', 3, '2027-03-31'],
    ]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(db().distributors.find((d) => d.firmName === 'Kanha Dairy Point')?.status).toBe(
      'PENDING_APPROVAL',
    );
    upload.mockRestore();
  });

  it('rejects disguised or oversized files before upload', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { router } = await renderApp('/register/start');
    await requestOtp(user, '9988776655');
    await enterOtp(user, '123456');
    await waitFor(() => expect(router.state.location.pathname).toBe('/register'));
    await user.type(await screen.findByLabelText(/Firm name/), 'X');
    await user.type(screen.getByLabelText(/Owner name/), 'Y');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText(/Address line 1/), 'A');
    await user.type(screen.getByLabelText(/^City/), 'B');
    await user.type(screen.getByLabelText(/District/), 'C');
    await user.type(screen.getByLabelText(/PIN code/), '224001');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('PAN card');

    await user.upload(
      screen.getByLabelText('PAN card'),
      new File(['MZ'], 'pan.exe', { type: 'application/x-msdownload' }),
    );
    expect(
      await screen.findByText('This file type is not allowed. Use PDF, JPG or PNG.'),
    ).toBeInTheDocument();
    const big = new File([new Uint8Array(6 * 1024 * 1024)], 'cheque.pdf', {
      type: 'application/pdf',
    });
    await user.upload(screen.getByLabelText('Cancelled cheque'), big);
    expect(await screen.findByText('The file is too large.')).toBeInTheDocument();
  });
});

describe('staff sign-in and role-based navigation', () => {
  async function staffLogin(user: UserEvent, email: string, password = 'Demo@12345') {
    await user.click(await screen.findByRole('tab', { name: 'Dairy staff' }));
    await user.type(screen.getByLabelText(/Email or mobile number/), email);
    await user.type(screen.getByLabelText(/^Password/), password);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
  }

  it('shows operations staff only the menu items their role allows', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login');
    await staffLogin(user, 'ops@shwetdhara.test');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));

    const nav = (await screen.findAllByRole('navigation', { name: 'Administration' }))[0]!;
    expect(within(nav).getByRole('link', { name: 'Orders' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Crates' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    expect(
      within(nav).queryByRole('link', { name: 'Roles & permissions' }),
    ).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Prices' })).toBeInTheDocument();

    await router.navigate('/admin/users');
    expect(await screen.findByText("You don't have access")).toBeInTheDocument();
  });

  it('requires a second factor for the super admin, who sees every section', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login');
    await staffLogin(user, 'superadmin@shwetdhara.test');
    expect(await screen.findByRole('heading', { name: "Confirm it's you" })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Digit 1 of 6'), '123456');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    const nav = (await screen.findAllByRole('navigation', { name: 'Administration' }))[0]!;
    expect(within(nav).getByRole('link', { name: 'Roles & permissions' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Settings' })).toBeInTheDocument();
  });

  it('rejects a wrong password with a clear message', async () => {
    const user = userEvent.setup();
    await renderApp('/login');
    await staffLogin(user, 'admin@shwetdhara.test', 'wrong-password');
    expect(await screen.findByRole('alert')).toHaveTextContent('The login details are incorrect.');
  });

  it('returns to the page originally requested after signing in', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/admin/products');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    await staffLogin(user, 'admin@shwetdhara.test');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/products'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Products' })).toBeInTheDocument();
  });

  it('keeps staff out of the distributor portal', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login');
    await staffLogin(user, 'admin@shwetdhara.test');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    await router.navigate('/app');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
  });
});

describe('sessions', () => {
  it('restores the session after a reload and ends it on logout', async () => {
    const user = userEvent.setup();
    const first = await renderApp('/login');
    await requestOtp(user, '9876543210');
    await enterOtp(user, '123456');
    await waitFor(() => expect(first.router.state.location.pathname).toBe('/app'));
    first.unmount();

    // Simulate a page reload: in-memory state is gone, the refresh cookie remains.
    useAuth.setState({ status: 'loading', accessToken: null, principal: null });
    const second = await renderApp('/app');
    expect(useAuth.getState().status).toBe('authenticated');

    await user.click(await screen.findByRole('button', { name: /खाता मेन्यू|Account menu/ }));
    await user.click(await screen.findByRole('menuitem', { name: /लॉग आउट|Log out/ }));
    await waitFor(() => expect(second.router.state.location.pathname).toBe('/login'));

    await restoreSession();
    expect(useAuth.getState().status).toBe('anonymous');
  });

  it('revokes the whole session when a used refresh token is replayed', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login');
    await requestOtp(user, '9876543210');
    await enterOtp(user, '123456');
    await waitFor(() => expect(router.state.location.pathname).toBe('/app'));

    const stolen = db().cookie;
    await restoreSession(); // rotates the token
    expect(useAuth.getState().status).toBe('authenticated');
    db().cookie = stolen; // an attacker replays the old token
    await restoreSession();
    expect(useAuth.getState().status).toBe('anonymous');
    expect(Object.keys(db().refreshTokens)).toHaveLength(0);
  });

  it('lets a signed-in user switch language from the account menu and saves it', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp('/login');
    await user.click(await screen.findByRole('radio', { name: 'English' }));
    await requestOtp(user, '9876543210');
    await enterOtp(user, '123456');
    await waitFor(() => expect(router.state.location.pathname).toBe('/app'));
    await user.click(await screen.findByRole('button', { name: /Account menu/ }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'हिन्दी' }));
    await waitFor(() => expect(document.documentElement.lang).toBe('hi'));
    await waitFor(() => expect(db().users.find((u) => u.id === 101)?.language).toBe('hi'));
  });

  it('shows a not-found page for unknown addresses', async () => {
    await renderApp('/nowhere');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });
});
