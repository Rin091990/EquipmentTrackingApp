import { act, fireEvent, render, screen } from '@testing-library/react';
import NetworkSearch from './NetworkSearch';

const results = {
  switches: [
    { id: 1, building: 'הנדסה', name: 'Handasa01', ip_address: '10.0.0.4', manufacturer: 'Cisco' },
  ],
  points: [
    {
      id: 7,
      switch_id: 1,
      port_number: 9,
      point_label: 'A-10',
      office: '250',
      employee_name: 'ניר',
      building: 'הנדסה',
      switch_name: 'Handasa01',
      equipment_id: 4,
      equipment_category: 'computer',
      equipment_manufacturer: 'Lenovo',
      equipment_model: 'E14',
    },
  ],
  truncated: false,
};

const setup = (get = jest.fn().mockResolvedValue({ data: results })) => {
  const onSelect = jest.fn();
  const onUnauthorized = jest.fn();
  render(<NetworkSearch api={{ get }} onSelect={onSelect} onUnauthorized={onUnauthorized} />);
  const type = async (text) => {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
  };
  return { get, onSelect, onUnauthorized, type };
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('does not search until at least 2 characters are typed', async () => {
  const { get, type } = setup();
  await type('a');
  expect(get).not.toHaveBeenCalled();
  expect(screen.getByText('יש להקליד לפחות 2 תווים')).toBeInTheDocument();
});

it('debounces typing into a single request', async () => {
  const { get } = setup();
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: 'A-' } });
  fireEvent.change(input, { target: { value: 'A-1' } });
  fireEvent.change(input, { target: { value: ' A-10 ' } });
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('/network-search', { params: { q: 'A-10' } });
});

it('opens the switch and port of a picked result', async () => {
  const { onSelect, type } = setup();
  await type('A-10');

  fireEvent.click(screen.getByRole('button', { name: /נקודה A-10/ }));
  expect(onSelect).toHaveBeenCalledWith({ building: 'הנדסה', switchId: 1, port: 9 });

  fireEvent.click(screen.getByRole('button', { name: /^Handasa01/ }));
  expect(onSelect).toHaveBeenLastCalledWith({ building: 'הנדסה', switchId: 1 });
  expect(screen.getByText('מחשב Lenovo E14')).toBeInTheDocument();
});

it('shows an empty state and logs out on 401', async () => {
  const get = jest
    .fn()
    .mockResolvedValueOnce({ data: { switches: [], points: [], truncated: false } })
    .mockRejectedValueOnce({ response: { status: 401 } });
  const { onUnauthorized, type } = setup(get);

  await type('zz');
  expect(screen.getByText('לא נמצאו תוצאות עבור "zz".')).toBeInTheDocument();

  await type('zzz');
  expect(onUnauthorized).toHaveBeenCalled();
});
