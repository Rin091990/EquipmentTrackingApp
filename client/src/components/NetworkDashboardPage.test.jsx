import { act, fireEvent, render, screen, within } from '@testing-library/react';
import NetworkDashboardPage from './NetworkDashboardPage';

const dashboard = {
  nearFullRatio: 0.8,
  totals: {
    switchCount: 2,
    portCount: 20,
    usedPorts: 17,
    linkedPoints: 5,
    unassignedPoints: 2,
    usage: 0.85,
    nearFullSwitches: 1,
    issueCount: 1,
  },
  buildings: [
    {
      building: 'הנדסה',
      switchCount: 2,
      portCount: 20,
      usedPorts: 17,
      linkedPoints: 5,
      unassignedPoints: 2,
      nearFullSwitches: 1,
      issueCount: 1,
      usage: 0.85,
    },
  ],
  nearFullSwitches: [
    { id: 1, building: 'הנדסה', name: 'SW-1', portCount: 10, usedPorts: 9, usage: 0.9 },
  ],
  issues: [
    {
      pointId: 7,
      pointLabel: 'A-10',
      port: 3,
      building: 'הנדסה',
      switchId: 1,
      switchName: 'SW-1',
      kind: 'equipment_scrapped',
      message: 'הציוד המקושר סומן כגרוט',
    },
  ],
};

const renderPage = async (get) => {
  const onOpen = jest.fn();
  const onLogout = jest.fn();
  await act(async () => {
    render(
      <NetworkDashboardPage
        api={{ get }}
        onOpen={onOpen}
        onLogout={onLogout}
        onBack={jest.fn()}
        onCloseNotification={jest.fn()}
        onCancelDelete={jest.fn()}
        onConfirmDelete={jest.fn()}
      />
    );
  });
  return { onOpen, onLogout };
};

it('shows totals, building usage and near-full flags', async () => {
  await renderPage(jest.fn().mockResolvedValue({ data: dashboard }));

  const tiles = screen.getByRole('region', { name: 'סיכום רשת' });
  expect(within(tiles).getByText('85%')).toBeInTheDocument();
  expect(within(tiles).getByText('17 מתוך 20 · 2 switches')).toBeInTheDocument();
  expect(screen.getAllByText(/כמעט מלא$/).length).toBeGreaterThan(0);
  expect(screen.getByText('17 / 20 (85%)', { exact: false })).toBeInTheDocument();
});

it('opens a building, a switch or an issue port', async () => {
  const { onOpen } = await renderPage(jest.fn().mockResolvedValue({ data: dashboard }));

  fireEvent.click(screen.getByRole('button', { name: 'הנדסה' }));
  expect(onOpen).toHaveBeenLastCalledWith({ building: 'הנדסה' });

  fireEvent.click(screen.getByRole('button', { name: /^SW-1/ }));
  expect(onOpen).toHaveBeenLastCalledWith({ building: 'הנדסה', switchId: 1 });

  fireEvent.click(screen.getByRole('button', { name: /נקודה A-10/ }));
  expect(onOpen).toHaveBeenLastCalledWith({ building: 'הנדסה', switchId: 1, port: 3 });
  expect(screen.getByText('ציוד גרוט')).toBeInTheDocument();
});

it('shows an empty state when no switches exist', async () => {
  await renderPage(
    jest.fn().mockResolvedValue({
      data: { ...dashboard, totals: { ...dashboard.totals, switchCount: 0 } },
    })
  );
  expect(screen.getByText('עדיין לא הוגדרו switches באף מבנה.')).toBeInTheDocument();
});

it('logs out on 401 and offers a retry on other errors', async () => {
  const { onLogout } = await renderPage(jest.fn().mockRejectedValue({ response: { status: 401 } }));
  expect(onLogout).toHaveBeenCalled();

  const get = jest
    .fn()
    .mockRejectedValueOnce({ response: { status: 500, data: { error: 'db down' } } })
    .mockResolvedValueOnce({ data: dashboard });
  await renderPage(get);
  expect(screen.getByText(/db down/)).toBeInTheDocument();

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'נסה שוב' }));
  });
  expect(get.mock.calls.filter(([url]) => url === '/network-dashboard')).toHaveLength(2);
});
