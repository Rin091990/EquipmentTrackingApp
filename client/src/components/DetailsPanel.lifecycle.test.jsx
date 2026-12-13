import { act, fireEvent, render, screen, within } from '@testing-library/react';
import DetailsPanel from './DetailsPanel';

const laptop = {
  id: 4,
  name: 'ניר',
  email: 'nir@example.com',
  building: 'הנדסה',
  office: '250',
  category: 'computer',
  status: 'active',
  manufacturer: 'Lenovo',
  model: 'E14',
  serial_number: 'SN-4',
};
const phone = { ...laptop, id: 5, category: 'phone', manufacturer: 'Apple', model: 'iPhone' };
const otherEmployee = { ...laptop, id: 6, name: 'דנה', email: 'dana@example.com', office: '210' };
const available = {
  ...laptop,
  id: 7,
  status: 'available',
  name: null,
  email: null,
  building: null,
  office: null,
};

const renderPanel = async (detailsRow, post) => {
  const api = { get: jest.fn().mockResolvedValue({ data: [] }), post };
  const onEquipmentChanged = jest.fn();
  const onRequestError = jest.fn();
  await act(async () => {
    render(
      <DetailsPanel
        detailsRow={detailsRow}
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
        api={api}
        allRows={[laptop, phone, otherEmployee, available]}
        onEquipmentChanged={onEquipmentChanged}
        onRequestError={onRequestError}
      />
    );
  });
  return { onEquipmentChanged, onRequestError };
};

it('returns the selected equipment of the employee', async () => {
  const post = jest.fn().mockResolvedValue({ data: { message: 'הוחזר', rows: [] } });
  const { onEquipmentChanged } = await renderPanel(laptop, post);

  fireEvent.click(screen.getByRole('button', { name: 'החזרת ציוד' }));

  // Both items of this employee are listed and selected; other employees are not.
  const boxes = screen.getAllByRole('checkbox');
  expect(boxes).toHaveLength(2);
  expect(boxes.every((box) => box.checked)).toBe(true);

  fireEvent.click(boxes[1]);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'החזר 1 פריטים' }));
  });

  expect(post).toHaveBeenCalledWith('/equipment/return', { ids: [4] });
  expect(onEquipmentChanged).toHaveBeenCalledWith('הוחזר', null);
});

it('offers assign and scrap for available equipment instead of editing', async () => {
  const post = jest.fn().mockResolvedValue({ data: { message: 'שויך', row: { ...available, status: 'active' } } });
  const { onEquipmentChanged } = await renderPanel(available, post);

  expect(screen.queryByRole('button', { name: 'עריכה' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'החזרת ציוד' })).not.toBeInTheDocument();
  expect(screen.getByText('ציוד פנוי · ממתין לשיוך')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'שיוך לעובד' }));
  // Picking a known employee fills in the rest of their details.
  fireEvent.change(screen.getByLabelText('שם עובד'), { target: { value: 'דנה' } });
  expect(screen.getByLabelText('משרד')).toHaveValue('210');

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'שייך' }));
  });

  expect(post).toHaveBeenCalledWith('/equipment/7/assign', {
    name: 'דנה',
    email: 'dana@example.com',
    building: 'הנדסה',
    office: '210',
  });
  expect(onEquipmentChanged).toHaveBeenCalledWith('שויך', expect.objectContaining({ id: 7 }));
});

it('scraps available equipment after confirmation and reports errors', async () => {
  const error = { response: { status: 400, data: { error: 'x' } } };
  const post = jest.fn().mockRejectedValue(error);
  const { onRequestError } = await renderPanel(available, post);

  fireEvent.click(screen.getByRole('button', { name: 'סמן כגרוט' }));
  await act(async () => {
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'סמן כגרוט' }));
  });

  expect(post).toHaveBeenCalledWith('/equipment/7/scrap');
  expect(onRequestError).toHaveBeenCalledWith(error, 'שגיאה בגריטה');
});

it('copies a Lenovo serial, explains it, and opens Lenovo after the dialog is closed', async () => {
  const writeText = jest.fn().mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const open = jest.spyOn(window, 'open').mockImplementation(() => null);

  await renderPanel(laptop, jest.fn());
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'SN-4' }));
  });

  expect(writeText).toHaveBeenCalledWith('SN-4');
  const dialog = screen.getByRole('dialog', { name: 'הסיריאל הועתק' });
  expect(dialog).toHaveTextContent('SN-4');
  expect(dialog).toHaveTextContent('Ctrl+V');
  expect(open).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'סגור ופתח את בדיקת האחריות של Lenovo' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(open).toHaveBeenCalledWith('https://pcsupport.lenovo.com/il/he/warranty-lookup#/', '_blank', 'noopener,noreferrer');

  open.mockRestore();
  delete navigator.clipboard;
});

it('shows a plain serial for other manufacturers', async () => {
  await renderPanel(phone, jest.fn());
  expect(screen.queryByRole('button', { name: 'SN-4' })).not.toBeInTheDocument();
  expect(screen.getByText('SN-4')).toBeInTheDocument();
});

it('explains when the serial could not be copied, and Escape also opens Lenovo', async () => {
  const writeText = jest.fn().mockRejectedValue(new Error('denied'));
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const open = jest.spyOn(window, 'open').mockImplementation(() => null);

  await renderPanel(laptop, jest.fn());
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'SN-4' }));
  });

  expect(screen.getByRole('dialog', { name: 'הסיריאל לא הועתק' })).toHaveTextContent('SN-4');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(open).toHaveBeenCalledTimes(1);

  open.mockRestore();
  delete navigator.clipboard;
});
