import { act, fireEvent, render, screen } from '@testing-library/react';
import PendingLinksSection from './PendingLinksSection';

const point = (overrides) => ({
  id: 10,
  pointLabel: 'B-1',
  port: 5,
  office: '210',
  notes: null,
  building: 'הנדסה',
  switchId: 1,
  switchName: 'SW-1',
  released: false,
  suggested: false,
  ...overrides,
});

const pending = {
  items: [
    {
      equipmentId: 4,
      name: 'ניר',
      building: 'הנדסה',
      office: '210',
      category: 'computer',
      manufacturer: 'Lenovo',
      model: 'E14',
      serialNumber: 'SN-4',
      candidates: [
        point({ id: 13, pointLabel: 'B-4', port: 7, notes: 'היה מחובר: מחשב', released: true, suggested: true }),
        point({ id: 11, pointLabel: 'B-2', port: 2 }),
      ],
    },
    {
      equipmentId: 5,
      name: 'דנה',
      building: 'הנדסה',
      office: '300',
      category: 'computer',
      manufacturer: 'Dell',
      model: 'X',
      serialNumber: null,
      candidates: [],
    },
  ],
  releasedPoints: [point({ id: 14, pointLabel: 'A-10', office: '250', port: 9, notes: 'היה מחובר: מחשב', released: true })],
};

const renderSection = async ({ isAdmin = true, post = jest.fn(), get } = {}) => {
  const api = { get: get || jest.fn().mockResolvedValue({ data: pending }), post };
  const props = {
    api,
    isAdmin,
    onOpen: jest.fn(),
    onLinked: jest.fn(),
    onNotify: jest.fn(),
    onLogout: jest.fn(),
  };
  await act(async () => {
    render(<PendingLinksSection {...props} />);
  });
  return props;
};

it('lists pending equipment with the suggested point first, and freed points', async () => {
  const { onOpen } = await renderSection();

  expect(screen.getByText('מחשבים שממתינים לנקודה בקיר (2)')).toBeInTheDocument();
  const select = screen.getByLabelText('נקודה עבור מחשב Lenovo E14 של ניר');
  expect(select).toHaveValue('13');
  expect(screen.getByRole('option', { name: /B-4 · SW-1 פורט 7 · היה מחובר: מחשב · מומלץ/ })).toBeInTheDocument();
  expect(screen.getByText('אין נקודה פנויה במשרד 300')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /נקודה A-10/ }));
  expect(onOpen).toHaveBeenCalledWith({ building: 'הנדסה', switchId: 1, port: 9 });

  fireEvent.click(screen.getByRole('button', { name: 'למבנה' }));
  expect(onOpen).toHaveBeenLastCalledWith({ building: 'הנדסה' });
});

it('links the chosen point and reloads', async () => {
  const post = jest.fn().mockResolvedValue({ data: { message: 'נקודה B-2 קושרה לציוד' } });
  const { api, onNotify, onLinked } = await renderSection({ post });

  fireEvent.change(screen.getByLabelText('נקודה עבור מחשב Lenovo E14 של ניר'), { target: { value: '11' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'קשר' }));
  });

  expect(post).toHaveBeenCalledWith('/wall-points/11/link', { equipmentId: 4 });
  expect(onNotify).toHaveBeenCalledWith('נקודה B-2 קושרה לציוד', 'success');
  expect(onLinked).toHaveBeenCalled();
  expect(api.get).toHaveBeenCalledTimes(2);
});

it('reports a failed link', async () => {
  const post = jest.fn().mockRejectedValue({ response: { status: 409, data: { error: 'תפוס' } } });
  const { onNotify } = await renderSection({ post });

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'קשר' }));
  });

  expect(onNotify).toHaveBeenCalledWith('שגיאה בקישור: תפוס', 'error');
});

it('shows candidates without link controls to viewers', async () => {
  await renderSection({ isAdmin: false });

  expect(screen.queryByRole('button', { name: 'קשר' })).not.toBeInTheDocument();
  expect(screen.getByText('2 נקודות פנויות במשרד')).toBeInTheDocument();
});
