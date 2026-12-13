import { act, fireEvent, render, screen, within } from '@testing-library/react';
import InventoryPage from './InventoryPage';

const item = (overrides) => ({
  id: 10,
  equipmentId: 4,
  result: 'pending',
  category: 'computer',
  manufacturer: 'Lenovo',
  model: 'E14',
  serialNumber: 'SN-4',
  inventorySerial: 'INV-4',
  employeeName: 'ישראל',
  registeredBuilding: 'הנדסה',
  registeredOffice: '250',
  registeredStatus: 'active',
  foundOffice: null,
  scannedValue: null,
  locationAppliedAt: null,
  needsLocationUpdate: false,
  ...overrides,
});

const summary = (overrides) => ({
  expected: 2,
  found: 0,
  misplaced: 0,
  missing: 0,
  pending: 2,
  unexpected: 0,
  unknown: 0,
  ...overrides,
});

const openCount = {
  id: 1,
  building: 'הנדסה',
  office: null,
  status: 'open',
  startedBy: 'admin',
  startedAt: '2026-12-13T08:00:00Z',
  summary: summary(),
  items: [item(), item({ id: 11, equipmentId: 5, serialNumber: 'SN-5', employeeName: 'דנה', registeredOffice: '210' })],
};

const rows = [
  { id: 4, building: 'הנדסה', office: '250', status: 'active' },
  { id: 5, building: 'הנדסה', office: '210', status: 'active' },
  { id: 6, building: 'מחשוב', office: '12', status: 'active' },
];

const renderPage = async ({ isAdmin = true, api: overrides = {} } = {}) => {
  const api = {
    get: jest.fn(async (url) =>
      url === '/inventory-counts'
        ? { data: [{ ...openCount, summary: { expected: 2, found: 0, missing: 0, pending: 2, extra: 0 } }] }
        : { data: openCount }
    ),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
    ...overrides,
  };
  const props = { api, onNotify: jest.fn(), onEquipmentChanged: jest.fn(), onLogout: jest.fn() };
  await act(async () => {
    render(
      <InventoryPage
        {...props}
        isAdmin={isAdmin}
        rows={rows}
        onBack={jest.fn()}
        onCloseNotification={jest.fn()}
        onCancelDelete={jest.fn()}
        onConfirmDelete={jest.fn()}
      />
    );
  });
  return props;
};

const openFirstCount = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'מבנה הנדסה · כל המבנה' }));
  });
};

it('starts a count of a building office', async () => {
  const post = jest.fn().mockResolvedValue({ data: { message: 'הספירה התחילה', count: { ...openCount, office: '210' } } });
  const { onNotify } = await renderPage({ api: { post } });

  fireEvent.change(screen.getByLabelText('מבנה'), { target: { value: 'הנדסה' } });
  const office = screen.getByLabelText('משרד');
  expect(within(office).getAllByRole('option').map((option) => option.textContent)).toEqual([
    'כל המבנה',
    '210',
    '250',
  ]);
  fireEvent.change(office, { target: { value: '210' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'התחל ספירה' }));
  });

  expect(post).toHaveBeenCalledWith('/inventory-counts', { building: 'הנדסה', office: '210' });
  expect(onNotify).toHaveBeenCalledWith('הספירה התחילה', 'success');
  expect(screen.getByRole('heading', { name: 'מבנה הנדסה · משרד 210' })).toBeInTheDocument();
});

it('lists counts and shows a count grouped by office', async () => {
  await renderPage();

  expect(screen.getByText('0 / 2')).toBeInTheDocument();
  await openFirstCount();

  expect(screen.getByText('נמצאו 0 מתוך 2 (0%)')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /משרד 250/ })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /משרד 210/ })).toBeInTheDocument();
  expect(screen.getAllByText('ממתין')).toHaveLength(2);
});

it('scans a serial in the chosen office and shows the result', async () => {
  const scanned = {
    ...openCount,
    summary: summary({ found: 1, pending: 1, misplaced: 1 }),
    items: [item({ result: 'found', foundOffice: '210', needsLocationUpdate: true }), openCount.items[1]],
  };
  const post = jest.fn().mockResolvedValue({
    data: { outcome: 'misplaced', message: 'נמצא במשרד 210, רשום במבנה הנדסה, משרד 250', count: scanned },
  });
  await renderPage({ api: { post } });
  await openFirstCount();

  fireEvent.change(screen.getByLabelText('איפה אני'), { target: { value: '210' } });
  fireEvent.change(screen.getByLabelText('סיריאל או אינוונטר'), { target: { value: ' SN-4 ' } });
  await act(async () => {
    fireEvent.submit(screen.getByLabelText('סיריאל או אינוונטר').closest('form'));
  });

  expect(post).toHaveBeenCalledWith('/inventory-counts/1/scan', { value: 'SN-4', office: '210' });
  expect(screen.getByRole('status')).toHaveTextContent('נמצא במשרד 210, רשום במבנה הנדסה, משרד 250');
  expect(screen.getByLabelText('סיריאל או אינוונטר')).toHaveValue('');
  expect(screen.getByRole('heading', { name: 'נמצאו במקום אחר מהרשום (1)' })).toBeInTheDocument();
});

it('marks an item found by hand and updates a misplaced item location', async () => {
  const misplaced = {
    ...openCount,
    items: [item({ result: 'found', foundOffice: '210', needsLocationUpdate: true }), openCount.items[1]],
  };
  const patch = jest.fn().mockResolvedValue({ data: { count: misplaced } });
  const post = jest.fn().mockResolvedValue({
    data: { message: 'המיקום עודכן למשרד 210', count: { ...misplaced, items: [item({ result: 'found', foundOffice: '210', locationAppliedAt: 'x' })] } },
  });
  const { onNotify, onEquipmentChanged } = await renderPage({ api: { patch, post } });
  await openFirstCount();

  await act(async () => {
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
  });
  expect(patch).toHaveBeenCalledWith('/inventory-counts/1/items/10', { result: 'found' });

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'עדכן למשרד 210' }));
  });
  expect(post).toHaveBeenCalledWith('/inventory-counts/1/items/10/apply-location');
  expect(onNotify).toHaveBeenCalledWith('המיקום עודכן למשרד 210', 'success');
  expect(onEquipmentChanged).toHaveBeenCalled();
  expect(screen.getByText('הועבר למשרד 210')).toBeInTheDocument();
});

it('finishes a count after confirmation and shows what is missing', async () => {
  const done = {
    ...openCount,
    status: 'done',
    summary: summary({ pending: 0, missing: 2 }),
    items: openCount.items.map((entry) => ({ ...entry, result: 'missing' })),
  };
  const post = jest.fn().mockResolvedValue({ data: { message: 'הספירה הסתיימה', count: done } });
  await renderPage({ api: { post } });
  await openFirstCount();

  fireEvent.click(screen.getByRole('button', { name: 'סיים ספירה' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('2 פריטים שלא נמצאו יסומנו כחסרים');
  await act(async () => {
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'סיים ספירה' }));
  });

  expect(post).toHaveBeenCalledWith('/inventory-counts/1/finish');
  expect(screen.getByRole('heading', { name: 'חסרים (2)' })).toBeInTheDocument();
  expect(screen.queryByLabelText('סיריאל או אינוונטר')).not.toBeInTheDocument();
});

it('shows counts read-only to viewers', async () => {
  await renderPage({ isAdmin: false });

  expect(screen.queryByRole('button', { name: 'התחל ספירה' })).not.toBeInTheDocument();
  await openFirstCount();
  expect(screen.queryByLabelText('סיריאל או אינוונטר')).not.toBeInTheDocument();
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'סיים ספירה' })).not.toBeInTheDocument();
});
