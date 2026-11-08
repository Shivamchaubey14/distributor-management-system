import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Input } from '@/components/ui/input';
import { renderUi } from '@/test/render';
import { CycleCard } from './cards';
import { DataTable } from './data-table';
import { DateText, Money } from './format';
import { ConfirmDialog, FormField } from './forms';
import { LanguageSwitch } from './language-switch';
import { CartBar } from './ordering';
import { QuantityStepper } from './quantity-stepper';
import { OrderStatusBadge } from './status-badge';

function Stepper({
  initial = 0,
  multiple = 1,
  min = 1,
}: {
  initial?: number;
  multiple?: number;
  min?: number;
}) {
  const [value, setValue] = useState(initial);
  return (
    <QuantityStepper
      value={value}
      onChange={setValue}
      rule={{ minOrderQty: min, orderMultiple: multiple }}
      name="Toned Milk"
    />
  );
}

describe('QuantityStepper', () => {
  it('steps by the order multiple and back to zero', async () => {
    const user = userEvent.setup();
    await renderUi(<Stepper multiple={12} min={12} />);
    const input = screen.getByLabelText('Quantity of Toned Milk');
    const plus = screen.getByLabelText('Increase quantity of Toned Milk');
    const minus = screen.getByLabelText('Decrease quantity of Toned Milk');

    expect(minus).toBeDisabled();
    await user.click(plus);
    expect(input).toHaveValue('12');
    await user.click(plus);
    expect(input).toHaveValue('24');
    await user.click(minus);
    await user.click(minus);
    expect(input).toHaveValue('0');
  });

  it('accepts typed quantities and explains rule violations in Hindi', async () => {
    const user = userEvent.setup();
    await renderUi(<Stepper multiple={12} min={12} />, { lang: 'hi' });
    const input = screen.getByLabelText('Toned Milk की मात्रा');
    await user.click(input);
    await user.keyboard('20{Enter}');
    expect(input).toHaveValue('20');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('12 के गुणकों में ऑर्डर करें');
  });

  it('supports arrow keys while typing and ignores non-digits', async () => {
    const user = userEvent.setup();
    await renderUi(<Stepper initial={5} />);
    const input = screen.getByLabelText('Quantity of Toned Milk');
    await user.click(input);
    await user.keyboard('{ArrowUp}');
    expect(input).toHaveValue('6');
    await user.clear(input);
    await user.keyboard('1a5{Enter}');
    expect(input).toHaveValue('15');
  });
});

describe('formatting components', () => {
  it('renders money and dates in Hindi with Western digits', async () => {
    await renderUi(
      <p>
        <Money value="108000.00" /> <DateText value="2025-09-01" />
      </p>,
      { lang: 'hi' },
    );
    expect(screen.getByText(/1,08,000\.00/)).toBeInTheDocument();
    expect(screen.getByText(/^01 सि/)).toBeInTheDocument();
  });

  it('labels order statuses in the current language', async () => {
    await renderUi(<OrderStatusBadge status="DISPATCHED" />, { lang: 'hi' });
    expect(screen.getByText('रवाना')).toBeInTheDocument();
  });
});

describe('FormField', () => {
  it('translates the validation key and links it to the control', async () => {
    await renderUi(
      <FormField label="Mobile number" error="validation.mobile" required>
        <Input />
      </FormField>,
    );
    const input = screen.getByLabelText(/Mobile number/);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a valid 10-digit mobile number');
  });
});

describe('DataTable', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: `Row ${i + 1}` }));
  const columns = [{ accessorKey: 'name', header: 'Name' }];

  it('shows the page range and moves pages', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    await renderUi(
      <DataTable
        columns={columns}
        data={rows}
        total={47}
        page={1}
        pageSize={10}
        onPageChange={onPageChange}
      />,
    );
    expect(screen.getByText('Showing 1–10 of 47')).toBeInTheDocument();
    expect(screen.getByLabelText('Previous')).toBeDisabled();
    await user.click(screen.getByLabelText('Next'));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it('requests sorting from the parent', async () => {
    const user = userEvent.setup();
    const onSortingChange = vi.fn();
    await renderUi(
      <DataTable
        columns={columns}
        data={rows}
        total={10}
        page={1}
        pageSize={10}
        onPageChange={() => undefined}
        sorting={[]}
        onSortingChange={onSortingChange}
      />,
    );
    await user.click(screen.getByRole('button', { name: /Name/ }));
    expect(onSortingChange).toHaveBeenCalledWith([{ id: 'name', desc: false }]);
  });

  it('renders empty and error states inside the table', async () => {
    const onRetry = vi.fn();
    const { rerender } = await renderUi(
      <DataTable
        columns={columns}
        data={[]}
        total={0}
        page={1}
        pageSize={10}
        onPageChange={() => undefined}
      />,
    );
    expect(screen.getByText('No records match these filters')).toBeInTheDocument();
    rerender(
      <DataTable
        columns={columns}
        data={[]}
        total={0}
        page={1}
        pageSize={10}
        onPageChange={() => undefined}
        error
        onRetry={onRetry}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe('ConfirmDialog', () => {
  it('confirms and cancels', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    await renderUi(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Cancel order AM250902-000123?"
        confirmLabel="Cancel order"
        cancelLabel="Keep order"
        onConfirm={onConfirm}
      />,
    );
    expect(
      screen.getByRole('alertdialog', { name: 'Cancel order AM250902-000123?' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel order' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Keep order' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('cards and cart', () => {
  it('shows the cutoff countdown and cycle state', async () => {
    await renderUi(
      <CycleCard
        cycleCode="AM"
        nameEn="Morning (AM)"
        nameHi="सुबह (AM)"
        deliveryDate="2025-09-02"
        cutoffAt="2025-09-01T08:30:00.000Z"
        state="NOT_PLACED"
        submitted={0}
        expected={1}
        orderValue={null}
        now={new Date('2025-09-01T03:10:00Z')}
        onAction={() => undefined}
      />,
      { lang: 'hi' },
    );
    expect(screen.getByText('कटऑफ़ में 5 घं 20 मि बाकी')).toBeInTheDocument();
    expect(screen.getByText('0/1 ऑर्डर')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ऑर्डर दें' })).toBeEnabled();
  });

  it('disables ordering once the cutoff has passed', async () => {
    await renderUi(
      <CycleCard
        cycleCode="AM"
        nameEn="Morning (AM)"
        nameHi={null}
        deliveryDate="2025-09-02"
        cutoffAt="2025-09-01T08:30:00.000Z"
        state="NOT_PLACED"
        submitted={0}
        expected={1}
        orderValue={null}
        now={new Date('2025-09-01T09:00:00Z')}
        onAction={() => undefined}
      />,
    );
    expect(screen.getByText('Ordering closed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Place order' })).toBeDisabled();
  });

  it('pluralises the cart bar', async () => {
    await renderUi(<CartBar lineCount={4} total="2410.00" onOpen={() => undefined} />);
    expect(screen.getByText('View cart (4 items)')).toBeInTheDocument();
    expect(screen.getByText('₹2,410.00')).toBeInTheDocument();
  });
});

describe('LanguageSwitch', () => {
  it('switches language and updates the document', async () => {
    const user = userEvent.setup();
    await renderUi(<LanguageSwitch />);
    await user.click(screen.getByRole('radio', { name: 'हिन्दी' }));
    await waitFor(() => expect(document.documentElement.lang).toBe('hi'));
    expect(screen.getByRole('radio', { name: 'हिन्दी' })).toHaveAttribute('aria-checked', 'true');
    expect(localStorage.getItem('dms.language')).toBe('hi');
  });
});
