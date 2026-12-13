import { act, fireEvent, render, screen, within } from '@testing-library/react';
import EquipmentAlertsPage from './EquipmentAlertsPage';
import DetailsPanel from './DetailsPanel';

const item = (overrides) => ({
  id: 4,
  name: 'ישראל',
  building: 'הנדסה',
  office: '250',
  category: 'computer',
  manufacturer: 'Lenovo',
  model: 'E14',
  serialNumber: 'SN-4',
  status: 'active',
  supplier: 'Bynet',
  purchaseDate: '2021-01-10',
  warrantyUntil: '2027-01-12',
  warrantyDaysLeft: 30,
  ageYears: 5,
  ...overrides,
});

const alerts = {
  settings: { warrantyDays: 60, ageYears: 4 },
  counts: { warrantyExpiring: 1, warrantyExpired: 1, aging: 1, missingPurchaseDate: 3, total: 6 },
  warrantyExpiring: [item()],
  warrantyExpired: [item({ id: 5, status: 'available', name: null, warrantyUntil: '2026-01-01', warrantyDaysLeft: -346 })],
  aging: [item({ id: 6, purchaseDate: '2020-03-01' })],
};

const renderPage = async ({ isAdmin = true, post = jest.fn() } = {}) => {
  const api = { get: jest.fn().mockResolvedValue({ data: alerts }), post };
  const props = { onOpenItem: jest.fn(), onNotify: jest.fn(), onEquipmentChanged: jest.fn() };
  await act(async () => {
    render(
      <EquipmentAlertsPage
        {...props}
        api={api}
        isAdmin={isAdmin}
        onBack={jest.fn()}
        onLogout={jest.fn()}
        onCloseNotification={jest.fn()}
        onCancelDelete={jest.fn()}
        onConfirmDelete={jest.fn()}
      />
    );
  });
  return { api, ...props };
};

it('lists warranty and age alerts and opens an item', async () => {
  const { onOpenItem } = await renderPage();

  expect(screen.getByRole('heading', { name: 'אחריות שמסתיימת ב-60 הימים הקרובים (1)' })).toBeInTheDocument();
  expect(screen.getByText('בעוד 30 ימים · 12/01/2027')).toBeInTheDocument();
  expect(screen.getByText('פגה ב-01/01/2026')).toBeInTheDocument();
  expect(screen.getByText(/נרכש 01\/03\/2020/)).toBeInTheDocument();
  expect(screen.getByText('פנוי · ממתין לשיוך')).toBeInTheDocument();
  expect(screen.getByRole('note')).toHaveTextContent('ל-3 מתוך 6 פריטים');

  fireEvent.click(screen.getByText('בעוד 30 ימים · 12/01/2027'));
  expect(onOpenItem).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
});

it('reloads with other limits', async () => {
  const { api } = await renderPage();

  await act(async () => {
    fireEvent.change(screen.getByLabelText('אחריות שמסתיימת בתוך'), { target: { value: '90' } });
  });

  expect(api.get).toHaveBeenLastCalledWith('/equipment-alerts', { params: { warrantyDays: 90, ageYears: 4 } });
});

it('previews and applies a purchase dates import', async () => {
  const preview = {
    summary: { update: 1, unchanged: 0, merged: 1, not_found: 1, invalid: 0, empty: 0 },
    dateOrder: 'mdy',
    dateOrderSource: 'file',
    items: [
      { rowNumber: 2, key: 'SN-4', action: 'update', title: 'מחשב Lenovo E14', employee: 'ישראל', changes: [{ field: 'purchase_date', label: 'תאריך רכישה', old: null, new: '2024-01-15' }] },
      { rowNumber: 3, key: 'SN-404', action: 'not_found', error: 'לא נמצא ציוד' },
      { rowNumber: 4, key: 'SN-4', action: 'merged', note: 'אוחד עם שורה 2' },
    ],
  };
  const post = jest
    .fn()
    .mockResolvedValueOnce({ data: preview })
    .mockResolvedValueOnce({ data: { ...preview, applied: true, message: 'עודכנו פרטי רכישה ל-1 פריטים' } });
  const { onNotify, onEquipmentChanged } = await renderPage({ post });

  fireEvent.click(screen.getByRole('button', { name: 'ייבוא תאריכים מ-Excel' }));
  const file = new File(['x'], 'dates.xlsx');
  file.arrayBuffer = () => Promise.resolve(new ArrayBuffer(1));
  await act(async () => {
    fireEvent.change(screen.getByLabelText('בחר קובץ Excel עם תאריכי רכישה'), { target: { files: [file] } });
  });

  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText('1 ידולגו')).toBeInTheDocument();
  expect(within(dialog).getByText('1 שורות אוחדו')).toBeInTheDocument();
  expect(within(dialog).getByText('אוחד עם שורה 2')).toBeInTheDocument();
  expect(within(dialog).getByText('התאריכים נקראו כחודש/יום/שנה (זוהה מהקובץ).')).toBeInTheDocument();
  expect(within(dialog).getByText('תאריך רכישה: - ← 15/01/2024')).toBeInTheDocument();

  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'עדכן 1 פריטים' }));
  });

  expect(post).toHaveBeenLastCalledWith('/equipment/purchase-import', expect.any(ArrayBuffer), expect.objectContaining({ params: { apply: 1 } }));
  expect(onNotify).toHaveBeenCalledWith('עודכנו פרטי רכישה ל-1 פריטים', 'success');
  expect(onEquipmentChanged).toHaveBeenCalled();
});

it('downloads the Lenovo list and re-reads the file with another date order', async () => {
  const preview = {
    summary: { update: 1, unchanged: 0, merged: 0, not_found: 0, invalid: 0, empty: 0 },
    dateOrder: 'dmy',
    dateOrderSource: 'default',
    items: [{ rowNumber: 2, key: 'PF1', action: 'update', title: 'מחשב', changes: [] }],
  };
  const post = jest.fn().mockResolvedValue({ data: preview });
  const { api } = await renderPage({ post });
  window.URL.createObjectURL = jest.fn(() => 'blob:x');
  window.URL.revokeObjectURL = jest.fn();
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  fireEvent.click(screen.getByRole('button', { name: 'ייבוא תאריכים מ-Excel' }));
  const dialog = screen.getByRole('dialog');
  api.get.mockResolvedValueOnce({ data: new Blob(['x']) });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'הורדת רשימת מחשבי Lenovo לבדיקה' }));
  });
  expect(api.get).toHaveBeenLastCalledWith('/equipment/warranty-lookup-export', {
    params: { manufacturer: 'lenovo' },
    responseType: 'blob',
  });
  expect(click).toHaveBeenCalled();
  expect(within(dialog).getByRole('link', { name: 'בדיקת האחריות של Lenovo' })).toHaveAttribute('target', '_blank');

  const file = new File(['x'], 'lenovo.xlsx');
  file.arrayBuffer = () => Promise.resolve(new ArrayBuffer(1));
  await act(async () => {
    fireEvent.change(within(dialog).getByLabelText('בחר קובץ Excel עם תאריכי רכישה'), { target: { files: [file] } });
  });
  expect(within(dialog).getByText(/אי אפשר לזהות מהקובץ/)).toBeInTheDocument();

  await act(async () => {
    fireEvent.change(within(dialog).getByLabelText('פורמט תאריכים'), { target: { value: 'mdy' } });
  });
  expect(post).toHaveBeenLastCalledWith('/equipment/purchase-import', expect.any(ArrayBuffer), expect.objectContaining({ params: { dateOrder: 'mdy' } }));
  click.mockRestore();
});

it('hides the import from viewers', async () => {
  await renderPage({ isAdmin: false });
  expect(screen.queryByRole('button', { name: 'ייבוא תאריכים מ-Excel' })).not.toBeInTheDocument();
});

it('edits purchase details from the details panel', async () => {
  const row = {
    id: 7,
    status: 'available',
    category: 'computer',
    manufacturer: 'Dell',
    model: 'T1',
    serial_number: 'SN-7',
    purchase_date: '2024-01-15',
    warranty_until: '2099-01-14',
    supplier: 'Bynet',
  };
  const patch = jest.fn().mockResolvedValue({ data: { message: 'פרטי הרכישה נשמרו', row } });
  const onEquipmentChanged = jest.fn();
  await act(async () => {
    render(
      <DetailsPanel
        detailsRow={row}
        isAdmin
        editingId={null}
        editForm={{}}
        onEditChange={jest.fn()}
        onClose={jest.fn()}
        onSaveEdit={jest.fn()}
        onCancelEdit={jest.fn()}
        onStartEdit={jest.fn()}
        onDelete={jest.fn()}
        onOpenHistory={jest.fn()}
        onExportEmployee={jest.fn()}
        api={{ get: jest.fn().mockResolvedValue({ data: [] }), patch }}
        allRows={[row]}
        onEquipmentChanged={onEquipmentChanged}
        onRequestError={jest.fn()}
      />
    );
  });

  expect(screen.getByText(/15\/01\/2024/)).toBeInTheDocument();
  expect(screen.getByText(/בתוקף עד 14\/01\/2099/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'פרטי רכישה' }));
  fireEvent.change(screen.getByLabelText('אחריות עד'), { target: { value: '2023-01-01' } });
  expect(screen.getByRole('alert')).toHaveTextContent('מוקדם מתאריך הרכישה');
  expect(screen.getByRole('button', { name: 'שמור' })).toBeDisabled();

  fireEvent.change(screen.getByLabelText('אחריות עד'), { target: { value: '2027-01-14' } });
  fireEvent.change(screen.getByLabelText('ספק'), { target: { value: 'Malam' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'שמור' }));
  });

  expect(patch).toHaveBeenCalledWith('/equipment/7/purchase', {
    purchaseDate: '2024-01-15',
    warrantyUntil: '2027-01-14',
    supplier: 'Malam',
  });
  expect(onEquipmentChanged).toHaveBeenCalledWith('פרטי הרכישה נשמרו', row);
});
