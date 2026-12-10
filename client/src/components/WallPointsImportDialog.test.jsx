import { act, fireEvent, render, screen } from '@testing-library/react';
import WallPointsImportDialog from './WallPointsImportDialog';

const networkSwitch = { id: 1, name: 'Handasa01' };

const preview = (overrides = {}) => ({
  sheetName: 'Handasa01',
  summary: { create: 1, update: 0, unchanged: 1, error: 0, ...overrides.summary },
  rows: overrides.rows || [
    {
      rowNumber: 5,
      port: 1,
      label: 'A-1',
      action: 'create',
      error: null,
      changes: [
        { field: 'port_number', label: 'פורט', old: null, new: '1' },
        { field: 'point_label', label: 'נקודה בקיר', old: null, new: 'A-1' },
      ],
    },
    { rowNumber: 6, port: 2, label: 'A-10', action: 'unchanged', error: null, changes: [] },
  ],
});

const makeFile = () => {
  const file = new File(['x'], 'network.xlsx');
  file.arrayBuffer = () => Promise.resolve(new ArrayBuffer(1));
  return file;
};

const setup = (post) => {
  const onImported = jest.fn();
  render(
    <WallPointsImportDialog
      api={{ post }}
      networkSwitch={networkSwitch}
      open
      onClose={jest.fn()}
      onImported={onImported}
      onRequestError={jest.fn()}
    />
  );
  const pickFile = async () => {
    await act(async () => {
      fireEvent.change(screen.getByLabelText('בחר קובץ Excel לייבוא נקודות'), {
        target: { files: [makeFile()] },
      });
    });
  };
  return { onImported, pickFile };
};

it('previews the file, then applies it', async () => {
  const points = [{ id: 1 }];
  const post = jest
    .fn()
    .mockResolvedValueOnce({ data: preview() })
    .mockResolvedValueOnce({ data: { ...preview(), points, message: 'יובאו' } });
  const { onImported, pickFile } = setup(post);

  await pickFile();

  expect(post).toHaveBeenCalledWith(
    '/switches/1/wall-points/import',
    expect.any(ArrayBuffer),
    expect.objectContaining({ params: undefined })
  );
  expect(screen.getByText('נקודה בקיר: A-1')).toBeInTheDocument();
  expect(screen.queryByText('A-10')).not.toBeInTheDocument();

  fireEvent.click(screen.getByLabelText('הצג גם ללא שינוי'));
  expect(screen.getByText('A-10')).toBeInTheDocument();

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'שמור 1 שינויים' }));
  });
  expect(post).toHaveBeenLastCalledWith(
    '/switches/1/wall-points/import',
    expect.any(ArrayBuffer),
    expect.objectContaining({ params: { apply: true } })
  );
  expect(onImported).toHaveBeenCalledWith(points, 'יובאו');
});

it('blocks saving while rows have errors', async () => {
  const post = jest.fn().mockResolvedValue({
    data: preview({
      summary: { create: 1, unchanged: 0, error: 1 },
      rows: [
        { rowNumber: 5, port: 1, label: 'A-1', action: 'error', error: 'הציוד לא נמצא', changes: [] },
      ],
    }),
  });
  const { pickFile } = setup(post);

  await pickFile();

  expect(screen.getByText('הציוד לא נמצא')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'שמור 1 שינויים' })).toBeDisabled();
});

it('shows a file-level error from the server', async () => {
  const post = jest
    .fn()
    .mockRejectedValue({ response: { status: 400, data: { error: 'הגיליון שייך ל-switch אחר' } } });
  const { pickFile } = setup(post);

  await pickFile();

  expect(screen.getByRole('alert')).toHaveTextContent('הגיליון שייך ל-switch אחר');
});
